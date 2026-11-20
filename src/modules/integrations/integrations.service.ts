import { and, asc, desc, eq, inArray, lt } from "drizzle-orm";
import { db } from "@/config/db";
import { HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import { openSecret, sealSecret } from "@/lib/secret-box";
import { calendarIntegrations, externalCalendars, oauthStates } from "@/models";
import {
  buildCalendarAuthUrl,
  exchangeCalendarCode,
  GoogleApiError,
  googleApi,
  googleCalendarEnabled,
  revokeGoogleToken,
} from "@/modules/integrations/google/google.client";
import { syncIntegration } from "@/modules/integrations/google/google.sync";
import type { CalendarSelectionInput } from "@/modules/integrations/integrations.schema";
import { generateCodeChallenge, generateCodeVerifier, generateToken, hashToken } from "@/utils";

const STATE_TTL_MS = 10 * 60 * 1000;
const NOT_CONNECTED = "Google Calendar n'est pas connecté.";

const assertEnabled = () => {
  if (!googleCalendarEnabled) {
    throw new HttpError(503, "L'intégration Google Calendar n'est pas configurée sur le serveur.");
  }
};

const findIntegration = (userId: string) =>
  db.query.calendarIntegrations.findFirst({
    where: and(eq(calendarIntegrations.userId, userId), eq(calendarIntegrations.provider, "google")),
  });

const kickSync = (integrationId: string) => {
  syncIntegration(integrationId).catch((err) => logger.error({ err }, "Synchronisation Google échouée"));
};

export const integrationsStatusService = async (userId: string) => {
  const integration = await findIntegration(userId);
  const calendars = integration
    ? await db
        .select()
        .from(externalCalendars)
        .where(eq(externalCalendars.integrationId, integration.id))
        .orderBy(desc(externalCalendars.primary), asc(externalCalendars.name))
    : [];
  return {
    google: {
      available: googleCalendarEnabled,
      connected: Boolean(integration),
      ...(integration
        ? {
            accountEmail: integration.accountEmail,
            status: integration.status,
            lastSyncedAt: integration.lastSyncedAt,
            lastError: integration.lastError,
            syncing: Boolean(integration.syncStartedAt),
            exportCalendar: integration.exportCalendarId ? { name: "Avenoir" } : null,
            connectedAt: integration.createdAt,
            calendars: calendars.map((c) => ({
              id: c.id,
              name: c.name,
              color: c.color,
              primary: c.primary,
              selected: c.selected,
            })),
          }
        : {}),
    },
  };
};

export const startGoogleConnectService = async (userId: string) => {
  assertEnabled();
  await db.delete(oauthStates).where(lt(oauthStates.expiresAt, new Date()));
  const state = generateToken();
  const binding = generateToken();
  const verifier = generateCodeVerifier();
  await db.insert(oauthStates).values({
    stateHash: hashToken(state),
    bindingHash: hashToken(binding),
    userId,
    provider: "google",
    codeVerifier: sealSecret(verifier),
    expiresAt: new Date(Date.now() + STATE_TTL_MS),
  });
  return { url: buildCalendarAuthUrl(state, generateCodeChallenge(verifier)), binding, ttlMs: STATE_TTL_MS };
};

export type CallbackFailure = "denied" | "expired" | "invalid_state" | "missing_scopes" | "failed";

export class CallbackError extends Error {
  constructor(public readonly reason: CallbackFailure) {
    super(reason);
  }
}

export const completeGoogleConnectService = async (input: {
  state: string;
  code: string;
  binding: string | undefined;
}) => {
  assertEnabled();
  const [stored] = await db
    .delete(oauthStates)
    .where(eq(oauthStates.stateHash, hashToken(input.state)))
    .returning();
  if (!stored) throw new CallbackError("invalid_state");
  if (stored.expiresAt < new Date()) throw new CallbackError("expired");
  if (!input.binding || hashToken(input.binding) !== stored.bindingHash) {
    throw new CallbackError("invalid_state");
  }

  let grant: Awaited<ReturnType<typeof exchangeCalendarCode>>;
  try {
    grant = await exchangeCalendarCode(input.code, openSecret(stored.codeVerifier));
  } catch (err) {
    if (err instanceof GoogleApiError && err.reason === "missing_scopes") throw new CallbackError("missing_scopes");
    logger.warn({ err: err instanceof Error ? err.message : err }, "Connexion Google Calendar échouée");
    throw new CallbackError("failed");
  }

  const existing = await findIntegration(stored.userId);
  const values = {
    accountId: grant.accountId,
    accountEmail: grant.accountEmail,
    refreshToken: sealSecret(grant.refreshToken),
    accessToken: sealSecret(grant.accessToken),
    accessTokenExpiresAt: grant.expiresAt,
    scopes: grant.scopes,
    status: "active" as const,
    lastError: null,
    syncStartedAt: null,
  };

  let integrationId: string;
  if (existing && existing.accountId === grant.accountId) {
    await db.update(calendarIntegrations).set(values).where(eq(calendarIntegrations.id, existing.id));
    integrationId = existing.id;
  } else {
    if (existing) {
      await revokeGoogleToken(existing);
      await db.delete(calendarIntegrations).where(eq(calendarIntegrations.id, existing.id));
    }
    const [created] = await db
      .insert(calendarIntegrations)
      .values({ userId: stored.userId, provider: "google", ...values })
      .returning({ id: calendarIntegrations.id });
    if (!created) throw new CallbackError("failed");
    integrationId = created.id;
  }

  kickSync(integrationId);
  return { userId: stored.userId };
};

export const updateCalendarSelectionService = async (userId: string, { calendars }: CalendarSelectionInput) => {
  const integration = await findIntegration(userId);
  if (!integration) throw new HttpError(404, NOT_CONNECTED);
  const ids = calendars.map((c) => c.id);
  const owned = await db
    .select({ id: externalCalendars.id })
    .from(externalCalendars)
    .where(and(eq(externalCalendars.integrationId, integration.id), inArray(externalCalendars.id, ids)));
  const known = new Set(owned.map((c) => c.id));
  const unknown = calendars.findIndex((c) => !known.has(c.id));
  if (unknown >= 0) {
    throw new HttpError(422, "Agenda introuvable.", [
      { source: "body", field: `calendars.${unknown}.id`, message: "Agenda introuvable." },
    ]);
  }
  for (const calendar of calendars) {
    await db
      .update(externalCalendars)
      .set({ selected: calendar.selected })
      .where(and(eq(externalCalendars.id, calendar.id), eq(externalCalendars.integrationId, integration.id)));
  }
  kickSync(integration.id);
  return integrationsStatusService(userId);
};

export const syncNowService = async (userId: string) => {
  const integration = await findIntegration(userId);
  if (!integration) throw new HttpError(404, NOT_CONNECTED);
  if (integration.status === "revoked") {
    throw new HttpError(409, "L'accès Google a été révoqué. Reconnectez votre compte.");
  }
  if (integration.status === "error") {
    await db
      .update(calendarIntegrations)
      .set({ status: "active", lastError: null })
      .where(eq(calendarIntegrations.id, integration.id));
  }
  kickSync(integration.id);
  return { started: true };
};

export const disconnectGoogleService = async (userId: string, removeCalendar: boolean) => {
  const integration = await findIntegration(userId);
  if (!integration) return;
  if (removeCalendar && integration.exportCalendarId && integration.status === "active") {
    await googleApi(integration, `/calendars/${encodeURIComponent(integration.exportCalendarId)}`, {
      method: "DELETE",
    }).catch((err) => logger.warn({ err: err instanceof Error ? err.message : err }, "Suppression de l'agenda Avenoir échouée"));
  }
  await revokeGoogleToken(integration);
  await db.delete(calendarIntegrations).where(eq(calendarIntegrations.id, integration.id));
};

export const purgeExpiredOauthStates = () =>
  db.delete(oauthStates).where(lt(oauthStates.expiresAt, new Date()));
