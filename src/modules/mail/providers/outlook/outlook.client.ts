import { eq } from "drizzle-orm";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { db } from "@/config/db";
import { env } from "@/config/env";
import { openSecret, sealSecret, secretBoxEnabled } from "@/lib/secret-box";
import { type CalendarIntegration, calendarIntegrations, type MailAccount, mailAccounts } from "@/models";

export const OUTLOOK_SCOPES = [
  "openid",
  "email",
  "profile",
  "offline_access",
  "User.Read",
  "Mail.ReadWrite",
  "Mail.Send",
] as const;

export const OUTLOOK_CALENDAR_SCOPES = [
  "openid",
  "email",
  "profile",
  "offline_access",
  "User.Read",
  "Calendars.ReadWrite",
] as const;

export type ScopeSet = { scopes: readonly string[]; required: readonly string[] };

export const MAIL_SCOPE_SET: ScopeSet = { scopes: OUTLOOK_SCOPES, required: ["mail.readwrite", "mail.send"] };
export const CALENDAR_SCOPE_SET: ScopeSet = { scopes: OUTLOOK_CALENDAR_SCOPES, required: ["calendars.readwrite"] };

export type GraphOwner = MailAccount | CalendarIntegration;

const isCalendarOwner = (owner: GraphOwner): owner is CalendarIntegration => "exportCalendarId" in owner;

const scopeSetOf = (owner: GraphOwner) => (isCalendarOwner(owner) ? CALENDAR_SCOPE_SET : MAIL_SCOPE_SET);
const GRAPH_SCOPE_PREFIX = "https://graph.microsoft.com/";

const AUTHORITY = env.MICROSOFT_AUTHORITY.replace(/\/$/, "");
const GRAPH_BASE = env.MICROSOFT_GRAPH_API_URL.replace(/\/$/, "");
const GRAPH_URL = new URL(GRAPH_BASE);
const REQUEST_TIMEOUT_MS = 20_000;
const EXPIRY_MARGIN_MS = 60_000;
const MAX_RETRY_DELAY_MS = 10_000;

export const outlookMailEnabled =
  Boolean(env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET && env.OUTLOOK_REDIRECT_URI) &&
  secretBoxEnabled;

export const outlookCalendarEnabled = outlookMailEnabled;

export const outlookWebhookEnabled = outlookMailEnabled && Boolean(env.OUTLOOK_WEBHOOK_URL);

export class OutlookApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "OutlookApiError";
  }
}

export class OutlookAuthRevokedError extends Error {
  constructor() {
    super("Accès Outlook révoqué");
    this.name = "OutlookAuthRevokedError";
  }
}

const clientId = () => env.MICROSOFT_CLIENT_ID as string;

export const buildOutlookAuthUrl = (state: string, codeChallenge: string, scopeSet: ScopeSet = MAIL_SCOPE_SET) => {
  const url = new URL(`${AUTHORITY}/oauth2/v2.0/authorize`);
  url.search = new URLSearchParams({
    client_id: clientId(),
    redirect_uri: env.OUTLOOK_REDIRECT_URI as string,
    response_type: "code",
    response_mode: "query",
    scope: scopeSet.scopes.join(" "),
    prompt: "select_account",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  }).toString();
  return url.toString();
};

type TokenResponse = {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
  error?: string;
};

const postToken = async (scopeSet: ScopeSet, body: Record<string, string>) => {
  const res = await fetch(`${AUTHORITY}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId(),
      client_secret: env.MICROSOFT_CLIENT_SECRET as string,
      scope: scopeSet.scopes.join(" "),
      ...body,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse;
  return { ok: res.ok, status: res.status, json };
};

const MICROSOFT_JWKS = createRemoteJWKSet(new URL(`${AUTHORITY}/discovery/v2.0/keys`));

const normalizeScope = (scope: string) =>
  (scope.toLowerCase().startsWith(GRAPH_SCOPE_PREFIX) ? scope.slice(GRAPH_SCOPE_PREFIX.length) : scope).toLowerCase();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const exchangeOutlookCode = async (code: string, codeVerifier: string, scopeSet: ScopeSet = MAIL_SCOPE_SET) => {
  const { ok, json } = await postToken(scopeSet, {
    grant_type: "authorization_code",
    code,
    code_verifier: codeVerifier,
    redirect_uri: env.OUTLOOK_REDIRECT_URI as string,
  });
  if (!ok || !json.access_token || !json.expires_in) throw new OutlookApiError(400, "Échange du code Microsoft refusé");
  if (!json.refresh_token) throw new OutlookApiError(400, "Microsoft n'a pas fourni d'accès hors ligne");
  if (!json.id_token) throw new OutlookApiError(400, "Identité Microsoft manquante");

  const granted = new Set((json.scope ?? "").split(" ").filter(Boolean).map(normalizeScope));
  if (scopeSet.required.some((s) => !granted.has(s))) {
    throw new OutlookApiError(403, "Permissions Outlook insuffisantes", "missing_scopes");
  }

  const { payload } = await jwtVerify(json.id_token, MICROSOFT_JWKS, { audience: clientId() });
  const tenantId = typeof payload.tid === "string" && UUID.test(payload.tid) ? payload.tid : null;
  if (!tenantId || payload.iss !== `https://login.microsoftonline.com/${tenantId}/v2.0`) {
    throw new OutlookApiError(400, "Émetteur Microsoft invalide");
  }
  const objectId = typeof payload.oid === "string" ? payload.oid : payload.sub;
  if (typeof objectId !== "string" || !objectId) throw new OutlookApiError(400, "Identité Microsoft invalide");

  const email =
    typeof payload.email === "string"
      ? payload.email
      : typeof payload.preferred_username === "string" && payload.preferred_username.includes("@")
        ? payload.preferred_username
        : null;

  return {
    accountId: `${tenantId}:${objectId}`.slice(0, 255),
    accountEmail: email?.slice(0, 255) ?? null,
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: new Date(Date.now() + json.expires_in * 1000),
    scopes: [...granted].join(" "),
  };
};

const REVOKED_ERRORS = new Set(["invalid_grant", "interaction_required", "consent_required", "unauthorized_client"]);

const refreshing = new Map<string, Promise<string>>();

const saveTokens = async (owner: GraphOwner, accessToken: string, expiresAt: Date, refreshToken: string) => {
  const values = { accessToken, accessTokenExpiresAt: expiresAt, refreshToken };
  if (isCalendarOwner(owner)) {
    await db.update(calendarIntegrations).set(values).where(eq(calendarIntegrations.id, owner.id));
  } else {
    await db.update(mailAccounts).set(values).where(eq(mailAccounts.id, owner.id));
  }
  owner.accessToken = accessToken;
  owner.accessTokenExpiresAt = expiresAt;
  owner.refreshToken = refreshToken;
};

const refreshAccessToken = async (account: GraphOwner) => {
  if (!account.refreshToken) throw new OutlookAuthRevokedError();
  const { ok, status, json } = await postToken(scopeSetOf(account), {
    grant_type: "refresh_token",
    refresh_token: openSecret(account.refreshToken),
  });
  if (!ok || !json.access_token || !json.expires_in) {
    if ((json.error && REVOKED_ERRORS.has(json.error)) || status === 401) throw new OutlookAuthRevokedError();
    throw new OutlookApiError(status, "Rafraîchissement du token Microsoft échoué");
  }
  const expiresAt = new Date(Date.now() + json.expires_in * 1000);
  const sealedAccess = sealSecret(json.access_token);
  const sealedRefresh = json.refresh_token ? sealSecret(json.refresh_token) : account.refreshToken;
  await saveTokens(account, sealedAccess, expiresAt, sealedRefresh);
  return json.access_token;
};

const accessTokenFor = async (account: GraphOwner) => {
  if (
    account.accessToken &&
    account.accessTokenExpiresAt &&
    account.accessTokenExpiresAt.getTime() - EXPIRY_MARGIN_MS > Date.now()
  ) {
    return openSecret(account.accessToken);
  }
  const key = `${isCalendarOwner(account) ? "calendar" : "mail"}:${account.id}`;
  const pending = refreshing.get(key);
  if (pending) return pending;
  const task = refreshAccessToken(account).finally(() => refreshing.delete(key));
  refreshing.set(key, task);
  return task;
};

export type GraphRequest = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  query?: Record<string, string | undefined>;
  body?: unknown;
  prefer?: string[];
};

export const graphUrl = (target: string, query?: Record<string, string | undefined>) => {
  const url = target.startsWith("https://") ? new URL(target) : new URL(`${GRAPH_BASE}${target}`);
  if (url.origin !== GRAPH_URL.origin || !url.pathname.startsWith(GRAPH_URL.pathname)) {
    throw new OutlookApiError(400, "Adresse Microsoft Graph invalide");
  }
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url;
};

const retryDelay = (res: Response, attempt: number) => {
  const header = Number(res.headers.get("retry-after"));
  const delay = Number.isFinite(header) && header > 0 ? header * 1000 : 500 * 2 ** attempt;
  return Math.min(delay, MAX_RETRY_DELAY_MS);
};

type GraphErrorBody = { error?: { code?: string; message?: string } };

const toApiError = async (res: Response) => {
  const body = (await res.json().catch(() => ({}))) as GraphErrorBody;
  return new OutlookApiError(res.status, body.error?.message ?? `Erreur Microsoft Graph (${res.status})`, body.error?.code);
};

export const graphFetch = async (
  account: GraphOwner,
  target: string,
  { method = "GET", query, body, prefer = [] }: GraphRequest = {},
): Promise<Response> => {
  const url = graphUrl(target, query);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const token = await accessTokenFor(account);
    const res = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        prefer: ['IdType="ImmutableId"', ...prefer].join(", "),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (res.ok) return res;

    if (res.status === 401 && attempt === 0) {
      await res.body?.cancel();
      account.accessTokenExpiresAt = null;
      continue;
    }
    if ((res.status === 429 || res.status === 503 || res.status === 504) && attempt < 2) {
      await res.body?.cancel();
      await Bun.sleep(retryDelay(res, attempt));
      continue;
    }
    throw await toApiError(res);
  }
  throw new OutlookApiError(503, "Microsoft Graph indisponible");
};

export const graphApi = async <T>(account: GraphOwner, target: string, options: GraphRequest = {}): Promise<T> => {
  const res = await graphFetch(account, target, options);
  if (res.status === 202 || res.status === 204) return undefined as T;
  return (await res.json()) as T;
};

export const uploadChunk = async (uploadUrl: string, chunk: Uint8Array, start: number, total: number) => {
  const url = new URL(uploadUrl);
  if (url.protocol !== "https:") throw new OutlookApiError(400, "Session d'envoi invalide");
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await fetch(url, {
      method: "PUT",
      headers: {
        "content-type": "application/octet-stream",
        "content-length": String(chunk.byteLength),
        "content-range": `bytes ${start}-${start + chunk.byteLength - 1}/${total}`,
      },
      body: chunk,
      signal: AbortSignal.timeout(60_000),
    });
    if (res.ok) {
      await res.body?.cancel();
      return;
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      await res.body?.cancel();
      await Bun.sleep(retryDelay(res, attempt));
      continue;
    }
    throw await toApiError(res);
  }
};

type OutlookProfile = { displayName?: string | null; mail?: string | null; userPrincipalName?: string | null };

export const fetchOutlookProfile = async (accessToken: string) => {
  const res = await fetch(graphUrl("/me", { $select: "displayName,mail,userPrincipalName" }), {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw await toApiError(res);
  const profile = (await res.json()) as OutlookProfile;
  const email = [profile.mail, profile.userPrincipalName].find((v) => typeof v === "string" && v.includes("@"));
  return {
    email: email?.trim().slice(0, 255) ?? null,
    displayName: profile.displayName?.trim().slice(0, 120) || null,
  };
};
