import { eq } from "drizzle-orm";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { db } from "@/config/db";
import { env } from "@/config/env";
import { openSecret, sealSecret, secretBoxEnabled } from "@/lib/secret-box";
import { type CalendarIntegration, calendarIntegrations, type MailAccount, mailAccounts } from "@/models";

export const GOOGLE_CALENDAR_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
  "https://www.googleapis.com/auth/calendar.app.created",
] as const;

export const CONTACTS_SCOPE = "https://www.googleapis.com/auth/contacts.readonly";
export const OTHER_CONTACTS_SCOPE = "https://www.googleapis.com/auth/contacts.other.readonly";

export const GMAIL_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://mail.google.com/",
  CONTACTS_SCOPE,
  OTHER_CONTACTS_SCOPE,
] as const;

export type GoogleScopeSet = { scopes: readonly string[]; required: readonly string[] };

export const CALENDAR_SCOPES: GoogleScopeSet = {
  scopes: GOOGLE_CALENDAR_SCOPES,
  required: GOOGLE_CALENDAR_SCOPES.filter((s) => s.startsWith("https://")),
};

export const MAIL_SCOPES: GoogleScopeSet = { scopes: GMAIL_SCOPES, required: ["https://mail.google.com/"] };

export type GoogleOwner = CalendarIntegration | MailAccount;

const isCalendarOwner = (owner: GoogleOwner): owner is CalendarIntegration => "exportCalendarId" in owner;

const API_BASE = env.GOOGLE_CALENDAR_API_URL.replace(/\/$/, "");
const REVOKE_URL = env.GOOGLE_REVOKE_URL;
const REQUEST_TIMEOUT_MS = 15_000;
const EXPIRY_MARGIN_MS = 60_000;

export const googleCalendarEnabled = Boolean(env.GOOGLE_CALENDAR_REDIRECT_URI) && secretBoxEnabled;

export const gmailOauthEnabled = googleCalendarEnabled && env.GMAIL_OAUTH_ENABLED;

export class GoogleApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly reason?: string,
  ) {
    super(message);
    this.name = "GoogleApiError";
  }
}

export class GoogleAuthRevokedError extends Error {
  constructor() {
    super("Accès Google révoqué");
    this.name = "GoogleAuthRevokedError";
  }
}

export const buildCalendarAuthUrl = (state: string, codeChallenge: string, scopeSet: GoogleScopeSet = CALENDAR_SCOPES) => {
  const url = new URL(env.GOOGLE_AUTH_URL);
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: env.GOOGLE_CALENDAR_REDIRECT_URI as string,
    response_type: "code",
    scope: scopeSet.scopes.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  }).toString();
  return url.toString();
};

type TokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
  error?: string;
};

const postToken = async (body: Record<string, string>) => {
  const res = await fetch(env.GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      ...body,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse;
  return { ok: res.ok, status: res.status, json };
};

const GOOGLE_JWKS = createRemoteJWKSet(new URL(env.GOOGLE_JWKS_URL));

export const exchangeCalendarCode = async (
  code: string,
  codeVerifier: string,
  scopeSet: GoogleScopeSet = CALENDAR_SCOPES,
) => {
  const { ok, json } = await postToken({
    grant_type: "authorization_code",
    code,
    code_verifier: codeVerifier,
    redirect_uri: env.GOOGLE_CALENDAR_REDIRECT_URI as string,
  });
  if (!ok || !json.access_token) throw new GoogleApiError(400, "Échange du code Google refusé");
  if (!json.refresh_token) throw new GoogleApiError(400, "Google n'a pas fourni d'accès hors ligne");
  if (!json.id_token) throw new GoogleApiError(400, "Identité Google manquante");

  const granted = new Set((json.scope ?? "").split(" "));
  const missing = scopeSet.required.filter((s) => !granted.has(s));
  if (missing.length > 0) throw new GoogleApiError(403, "Permissions Google insuffisantes", "missing_scopes");

  const { payload } = await jwtVerify(json.id_token, GOOGLE_JWKS, {
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    audience: env.GOOGLE_CLIENT_ID,
  });
  if (typeof payload.sub !== "string") throw new GoogleApiError(400, "Identité Google invalide");

  return {
    accountId: payload.sub,
    accountEmail: typeof payload.email === "string" ? payload.email : null,
    displayName: typeof payload.name === "string" ? payload.name.trim().slice(0, 120) || null : null,
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: new Date(Date.now() + json.expires_in * 1000),
    scopes: [...granted].join(" "),
  };
};

const refreshing = new Map<string, Promise<string>>();

const refreshGoogleToken = async (integration: GoogleOwner) => {
  if (!integration.refreshToken) throw new GoogleAuthRevokedError();
  const { ok, status, json } = await postToken({
    grant_type: "refresh_token",
    refresh_token: openSecret(integration.refreshToken),
  });
  if (!ok) {
    if (json.error === "invalid_grant" || status === 401) throw new GoogleAuthRevokedError();
    throw new GoogleApiError(status, "Rafraîchissement du token Google échoué");
  }
  const expiresAt = new Date(Date.now() + json.expires_in * 1000);
  const accessToken = sealSecret(json.access_token);
  const refreshToken = json.refresh_token ? sealSecret(json.refresh_token) : integration.refreshToken;
  const values = { accessToken, accessTokenExpiresAt: expiresAt, refreshToken };
  if (isCalendarOwner(integration)) {
    await db.update(calendarIntegrations).set(values).where(eq(calendarIntegrations.id, integration.id));
  } else {
    await db.update(mailAccounts).set(values).where(eq(mailAccounts.id, integration.id));
  }
  integration.accessToken = accessToken;
  integration.accessTokenExpiresAt = expiresAt;
  integration.refreshToken = refreshToken;
  return json.access_token;
};

export const googleAccessToken = async (integration: GoogleOwner) => {
  if (
    integration.accessToken &&
    integration.accessTokenExpiresAt &&
    integration.accessTokenExpiresAt.getTime() - EXPIRY_MARGIN_MS > Date.now()
  ) {
    return openSecret(integration.accessToken);
  }
  const key = `${isCalendarOwner(integration) ? "calendar" : "mail"}:${integration.id}`;
  const pending = refreshing.get(key);
  if (pending) return pending;
  const task = refreshGoogleToken(integration).finally(() => refreshing.delete(key));
  refreshing.set(key, task);
  return task;
};

type ApiOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  query?: Record<string, string | undefined>;
  body?: unknown;
};

export const googleApi = async <T>(
  integration: CalendarIntegration,
  path: string,
  { method = "GET", query, body }: ApiOptions = {},
): Promise<T> => {
  const url = new URL(`${API_BASE}${path}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, value);
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const token = await googleAccessToken(integration);
    const res = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (res.status === 204) return undefined as T;
    if (res.ok) return (await res.json()) as T;

    if (res.status === 401 && attempt === 0) {
      integration.accessTokenExpiresAt = null;
      continue;
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      await Bun.sleep(500 * 2 ** attempt);
      continue;
    }
    const error = (await res.json().catch(() => ({}))) as {
      error?: { message?: string; errors?: { reason?: string }[] };
    };
    throw new GoogleApiError(
      res.status,
      error.error?.message ?? `Erreur Google Calendar (${res.status})`,
      error.error?.errors?.[0]?.reason,
    );
  }
  throw new GoogleApiError(503, "Google Calendar indisponible");
};

const GMAIL_SEND_URL = `${env.GMAIL_API_URL.replace(/\/$/, "")}/upload/gmail/v1/users/me/messages/send?uploadType=media`;
const GMAIL_SEND_TIMEOUT_MS = 120_000;

export const sendGmailMessage = async (account: MailAccount, raw: Buffer) => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const token = await googleAccessToken(account);
    const res = await fetch(GMAIL_SEND_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "message/rfc822" },
      body: raw,
      signal: AbortSignal.timeout(GMAIL_SEND_TIMEOUT_MS),
    });
    if (res.ok) {
      await res.body?.cancel();
      return;
    }
    if (res.status === 401 && attempt === 0) {
      await res.body?.cancel();
      account.accessTokenExpiresAt = null;
      continue;
    }
    if (res.status === 429 && attempt < 2) {
      await res.body?.cancel();
      await Bun.sleep(1000 * 2 ** attempt);
      continue;
    }
    const error = (await res.json().catch(() => ({}))) as {
      error?: { message?: string; errors?: { reason?: string }[] };
    };
    if (res.status === 401) throw new GoogleAuthRevokedError();
    throw new GoogleApiError(
      res.status,
      error.error?.message ?? `Erreur Gmail (${res.status})`,
      error.error?.errors?.[0]?.reason,
    );
  }
  throw new GoogleApiError(429, "Gmail limite les envois", "rateLimitExceeded");
};

export const revokeGoogleToken = async (integration: GoogleOwner) => {
  if (!integration.refreshToken) return;
  await fetch(REVOKE_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: openSecret(integration.refreshToken) }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }).catch(() => undefined);
};
