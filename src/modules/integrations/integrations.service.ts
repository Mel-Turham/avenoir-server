import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/config/db";
import { HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import { sealSecret } from "@/lib/secret-box";
import { calendarIntegrations, externalCalendars } from "@/models";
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
import { CallbackError, consumeOauthState, createOauthState } from "@/modules/integrations/oauth-state";
import { outlookStatusService } from "@/modules/integrations/outlook/outlook.service";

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
    outlook: await outlookStatusService(userId),
  };
};

export const startGoogleConnectService = async (userId: string) => {
  assertEnabled();
  const { state, binding, codeChallenge, ttlMs } = await createOauthState(userId, "google");
  return { url: buildCalendarAuthUrl(state, codeChallenge), binding, ttlMs };
};

export const completeGoogleConnectService = async (input: {
  state: string;
  code: string;
  binding: string | undefined;
}) => {
  assertEnabled();
  const stored = await consumeOauthState({ ...input, provider: "google" });

  let grant: Awaited<ReturnType<typeof exchangeCalendarCode>>;
  try {
    grant = await exchangeCalendarCode(input.code, stored.codeVerifier);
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
