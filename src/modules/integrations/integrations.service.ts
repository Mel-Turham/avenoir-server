import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/config/db";
import { HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import { sealSecret } from "@/lib/secret-box";
import { type CalendarIntegration, calendarIntegrations, externalCalendars } from "@/models";
import type { CalendarProviderName } from "@/modules/integrations/calendar/calendar.provider";
import { calendarProvider, syncIntegration } from "@/modules/integrations/calendar/calendar.sync";
import {
  buildCalendarAuthUrl,
  exchangeCalendarCode,
  GoogleApiError,
} from "@/modules/integrations/google/google.client";
import type { CalendarSelectionInput } from "@/modules/integrations/integrations.schema";
import { CallbackError, consumeOauthState, createOauthState } from "@/modules/integrations/oauth-state";
import {
  buildOutlookAuthUrl,
  CALENDAR_SCOPE_SET,
  exchangeOutlookCode,
  fetchOutlookProfile,
  OutlookApiError,
} from "@/modules/mail/providers/outlook/outlook.client";

type Grant = {
  accountId: string;
  accountEmail: string | null;
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  scopes: string;
};

const notConnected = (provider: CalendarProviderName) => `${calendarProvider(provider).label} n'est pas connecté.`;

const assertEnabled = (provider: CalendarProviderName) => {
  const target = calendarProvider(provider);
  if (!target.enabled()) {
    throw new HttpError(503, `L'intégration ${target.label} n'est pas configurée sur le serveur.`);
  }
};

const findIntegration = (userId: string, provider: CalendarProviderName) =>
  db.query.calendarIntegrations.findFirst({
    where: and(eq(calendarIntegrations.userId, userId), eq(calendarIntegrations.provider, provider)),
  });

const kickSync = (integrationId: string) => {
  syncIntegration(integrationId).catch((err) => logger.error({ err }, "Synchronisation d'agenda échouée"));
};

const statusOf = async (provider: CalendarProviderName, integration: CalendarIntegration | undefined) => {
  const calendars = integration
    ? await db
        .select()
        .from(externalCalendars)
        .where(eq(externalCalendars.integrationId, integration.id))
        .orderBy(desc(externalCalendars.primary), asc(externalCalendars.name))
    : [];
  return {
    available: calendarProvider(provider).enabled(),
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
  };
};

export const integrationsStatusService = async (userId: string) => {
  const [google, outlook] = await Promise.all([findIntegration(userId, "google"), findIntegration(userId, "outlook")]);
  return {
    google: await statusOf("google", google),
    outlook: await statusOf("outlook", outlook),
  };
};

export const startCalendarConnectService = async (userId: string, provider: CalendarProviderName) => {
  assertEnabled(provider);
  const { state, binding, codeChallenge, ttlMs } = await createOauthState(userId, provider, "calendar");
  const url =
    provider === "google"
      ? buildCalendarAuthUrl(state, codeChallenge)
      : buildOutlookAuthUrl(state, codeChallenge, CALENDAR_SCOPE_SET);
  return { url, binding, ttlMs };
};

const saveIntegration = async (userId: string, provider: CalendarProviderName, grant: Grant) => {
  const existing = await findIntegration(userId, provider);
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
      await calendarProvider(provider).revoke(existing);
      await db.delete(calendarIntegrations).where(eq(calendarIntegrations.id, existing.id));
    }
    const [created] = await db
      .insert(calendarIntegrations)
      .values({ userId, provider, ...values })
      .returning({ id: calendarIntegrations.id });
    if (!created) throw new CallbackError("failed", "calendar");
    integrationId = created.id;
  }
  kickSync(integrationId);
};

export const completeGoogleConnectService = async (input: {
  state: string;
  code: string;
  binding: string | undefined;
}) => {
  assertEnabled("google");
  const stored = await consumeOauthState({ ...input, provider: "google" });

  let grant: Grant;
  try {
    grant = await exchangeCalendarCode(input.code, stored.codeVerifier);
  } catch (err) {
    if (err instanceof GoogleApiError && err.reason === "missing_scopes") throw new CallbackError("missing_scopes");
    logger.warn({ err: err instanceof Error ? err.message : err }, "Connexion Google Calendar échouée");
    throw new CallbackError("failed");
  }
  await saveIntegration(stored.userId, "google", grant);
  return { userId: stored.userId };
};

export const completeOutlookCalendarConnect = async (stored: { userId: string; codeVerifier: string }, code: string) => {
  let grant: Grant;
  try {
    const exchanged = await exchangeOutlookCode(code, stored.codeVerifier, CALENDAR_SCOPE_SET);
    const profile = await fetchOutlookProfile(exchanged.accessToken).catch(() => null);
    grant = { ...exchanged, accountEmail: profile?.email ?? exchanged.accountEmail };
  } catch (err) {
    if (err instanceof OutlookApiError && err.code === "missing_scopes") {
      throw new CallbackError("missing_scopes", "calendar");
    }
    logger.warn({ err: err instanceof Error ? err.message : err }, "Connexion Outlook Calendar échouée");
    throw new CallbackError("failed", "calendar");
  }
  await saveIntegration(stored.userId, "outlook", grant);
};

export const updateCalendarSelectionService = async (
  userId: string,
  provider: CalendarProviderName,
  { calendars }: CalendarSelectionInput,
) => {
  const integration = await findIntegration(userId, provider);
  if (!integration) throw new HttpError(404, notConnected(provider));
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

export const syncNowService = async (userId: string, provider: CalendarProviderName) => {
  const integration = await findIntegration(userId, provider);
  if (!integration) throw new HttpError(404, notConnected(provider));
  if (integration.status === "revoked") {
    throw new HttpError(409, `L'accès à ${calendarProvider(provider).label} a été révoqué. Reconnectez votre compte.`);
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

export const disconnectCalendarService = async (
  userId: string,
  provider: CalendarProviderName,
  removeCalendar: boolean,
) => {
  const integration = await findIntegration(userId, provider);
  if (!integration) return;
  const target = calendarProvider(provider);
  if (removeCalendar && integration.exportCalendarId && integration.status === "active" && target.enabled()) {
    await target
      .deleteExportCalendar(integration, integration.exportCalendarId)
      .catch((err) =>
        logger.warn({ err: err instanceof Error ? err.message : err }, "Suppression de l'agenda Avenoir échouée"),
      );
  }
  await target.revoke(integration);
  await db.delete(calendarIntegrations).where(eq(calendarIntegrations.id, integration.id));
};
