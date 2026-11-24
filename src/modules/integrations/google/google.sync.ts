import { createHash } from "node:crypto";
import { and, eq, gte, inArray, isNull, lt, lte, max, ne, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/config/db";
import { appUrl } from "@/config/env";
import { logger } from "@/lib/logger";
import { emitToUser } from "@/lib/realtime";
import { shiftDate, zonedDate, zonedMidnight } from "@/lib/zoned-date";
import {
  type CalendarIntegration,
  calendarIntegrations,
  categories,
  eventAttendees,
  events,
  type ExternalCalendar,
  exportedEvents,
  externalCalendars,
  userSettings,
  users,
  workspaceMembers,
  workspaces,
} from "@/models";
import { GoogleApiError, GoogleAuthRevokedError, googleApi } from "@/modules/integrations/google/google.client";

export const GOOGLE_CATEGORY_ID = "google-calendar";
const DAY_MS = 24 * 60 * 60 * 1000;
const IMPORT_PAST_DAYS = 90;
const IMPORT_FUTURE_DAYS = 365;
const EXPORT_PAST_DAYS = 30;
const EXPORT_FUTURE_DAYS = 365;
const MAX_EVENTS_PER_CALENDAR = 2500;
const MAX_EXPORT_WRITES = 300;
const LOCK_TTL_MS = 10 * 60 * 1000;
const UPSERT_BATCH = 200;

type GoogleCalendarEntry = {
  id: string;
  summary?: string;
  summaryOverride?: string;
  backgroundColor?: string;
  primary?: boolean;
  accessRole?: string;
  deleted?: boolean;
};

type GoogleDate = { date?: string; dateTime?: string };

type GoogleEvent = {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  eventType?: string;
  start?: GoogleDate;
  end?: GoogleDate;
  attendees?: { self?: boolean; responseStatus?: string }[];
};

type Page<T> = { items?: T[]; nextPageToken?: string };

const clip = (value: string | undefined | null, max: number) => {
  const text = value?.trim();
  return text ? text.slice(0, max) : null;
};

const safeLink = (value: string | undefined) => {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && /(^|\.)google\.com$/.test(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
};

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

const ownerContext = async (userId: string) => {
  const [row] = await db
    .select({
      timezone: users.timezone,
      workspaceId: workspaces.id,
      reminderMinutes: userSettings.reminderMinutes,
    })
    .from(users)
    .innerJoin(workspaces, and(eq(workspaces.ownerId, users.id), eq(workspaces.kind, "personal")))
    .leftJoin(userSettings, eq(userSettings.userId, users.id))
    .where(eq(users.id, userId));
  if (!row) throw new Error("Espace personnel introuvable");
  return { ...row, reminderMinutes: row.reminderMinutes ?? 10 };
};

type Owner = Awaited<ReturnType<typeof ownerContext>>;

export const ensureGoogleCategory = async (workspaceId: string) => {
  const [last] = await db
    .select({ value: max(categories.position) })
    .from(categories)
    .where(eq(categories.workspaceId, workspaceId));
  await db
    .insert(categories)
    .values({
      workspaceId,
      id: GOOGLE_CATEGORY_ID,
      name: "Google Calendar",
      color: "blue",
      description: "Événements importés depuis Google Calendar",
      position: (last?.value ?? 0) + 1024,
    })
    .onConflictDoNothing();
};

export const refreshCalendarList = async (integration: CalendarIntegration) => {
  const entries: GoogleCalendarEntry[] = [];
  let pageToken: string | undefined;
  do {
    const page = await googleApi<Page<GoogleCalendarEntry>>(integration, "/users/me/calendarList", {
      query: { maxResults: "250", pageToken },
    });
    entries.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken && entries.length < 500);

  const visible = entries.filter((c) => !c.deleted && c.id !== integration.exportCalendarId);
  const existing = await db
    .select({ externalId: externalCalendars.externalId })
    .from(externalCalendars)
    .where(eq(externalCalendars.integrationId, integration.id));
  const known = new Set(existing.map((c) => c.externalId));

  for (const entry of visible) {
    const values = {
      name: (entry.summaryOverride ?? entry.summary ?? entry.id).slice(0, 255),
      color: entry.backgroundColor && HEX_COLOR.test(entry.backgroundColor) ? entry.backgroundColor : null,
      primary: entry.primary === true,
    };
    await db
      .insert(externalCalendars)
      .values({
        integrationId: integration.id,
        externalId: entry.id.slice(0, 255),
        selected: !known.has(entry.id) && entry.primary === true,
        ...values,
      })
      .onConflictDoUpdate({
        target: [externalCalendars.integrationId, externalCalendars.externalId],
        set: values,
      });
  }

  const ids = visible.map((c) => c.id.slice(0, 255));
  await db
    .delete(externalCalendars)
    .where(
      and(
        eq(externalCalendars.integrationId, integration.id),
        ids.length > 0 ? notInArray(externalCalendars.externalId, ids) : undefined,
      ),
    );
};

const toInstant = (value: GoogleDate | undefined, timeZone: string, isEnd: boolean) => {
  if (value?.dateTime) return { at: new Date(value.dateTime), allDay: false };
  if (value?.date && /^\d{4}-\d{2}-\d{2}$/.test(value.date)) {
    const day = isEnd ? shiftDate(value.date, -1) : value.date;
    return { at: zonedMidnight(day, timeZone), allDay: true };
  }
  return null;
};

const toLocalEvent = (event: GoogleEvent, calendar: ExternalCalendar, owner: Owner, userId: string) => {
  if (event.status === "cancelled" || event.eventType === "workingLocation") return null;
  if (event.attendees?.some((a) => a.self && a.responseStatus === "declined")) return null;
  const start = toInstant(event.start, owner.timezone, false);
  const end = toInstant(event.end, owner.timezone, true);
  if (!start || !end || Number.isNaN(start.at.getTime()) || Number.isNaN(end.at.getTime())) return null;

  const allDay = start.allDay;
  let endAt = end.at;
  if (allDay && endAt < start.at) endAt = start.at;
  if (!allDay && endAt <= start.at) endAt = new Date(start.at.getTime() + 60_000);

  return {
    workspaceId: owner.workspaceId,
    title: clip(event.summary, 200) ?? "(Sans titre)",
    description: clip(event.description, 5000),
    location: clip(event.location, 200),
    startAt: start.at,
    endAt,
    allDay,
    categoryId: GOOGLE_CATEGORY_ID,
    status: event.status === "tentative" ? ("tentative" as const) : ("confirmed" as const),
    source: "google" as const,
    externalCalendarId: calendar.id,
    externalId: event.id.slice(0, 1024),
    externalUrl: safeLink(event.htmlLink),
    createdById: userId,
  };
};

const importCalendar = async (
  integration: CalendarIntegration,
  calendar: ExternalCalendar,
  owner: Owner,
) => {
  const now = Date.now();
  const fetched: GoogleEvent[] = [];
  let pageToken: string | undefined;
  do {
    const page = await googleApi<Page<GoogleEvent>>(
      integration,
      `/calendars/${encodeURIComponent(calendar.externalId)}/events`,
      {
        query: {
          singleEvents: "true",
          orderBy: "startTime",
          timeMin: new Date(now - IMPORT_PAST_DAYS * DAY_MS).toISOString(),
          timeMax: new Date(now + IMPORT_FUTURE_DAYS * DAY_MS).toISOString(),
          maxResults: "250",
          pageToken,
        },
      },
    );
    fetched.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken && fetched.length < MAX_EVENTS_PER_CALENDAR);
  const complete = !pageToken;

  const rows = fetched.flatMap((e) => {
    const row = toLocalEvent(e, calendar, owner, integration.userId);
    return row ? [row] : [];
  });

  for (let i = 0; i < rows.length; i += UPSERT_BATCH) {
    const batch = rows.slice(i, i + UPSERT_BATCH);
    const saved = await db
      .insert(events)
      .values(batch)
      .onConflictDoUpdate({
        target: [events.externalCalendarId, events.externalId],
        targetWhere: sql`${events.externalCalendarId} IS NOT NULL`,
        set: {
          title: sql`excluded.title`,
          description: sql`excluded.description`,
          location: sql`excluded.location`,
          startAt: sql`excluded.start_at`,
          endAt: sql`excluded.end_at`,
          allDay: sql`excluded.all_day`,
          status: sql`excluded.status`,
          externalUrl: sql`excluded.external_url`,
          updatedAt: new Date(),
        },
      })
      .returning({ id: events.id });
    if (saved.length > 0) {
      await db
        .insert(eventAttendees)
        .values(saved.map((e) => ({ eventId: e.id, userId: integration.userId })))
        .onConflictDoNothing();
    }
  }

  if (complete) {
    const keep = rows.map((r) => r.externalId);
    await db
      .delete(events)
      .where(
        and(
          eq(events.externalCalendarId, calendar.id),
          keep.length > 0 ? notInArray(events.externalId, keep) : undefined,
        ),
      );
  }
  return rows.length;
};

type ExportBody = Record<string, unknown>;

const exportBody = (
  event: { id: string; title: string; description: string | null; location: string | null; startAt: Date; endAt: Date; allDay: boolean; status: string; workspace: string },
  owner: Owner,
): ExportBody => ({
  summary: event.title,
  description: [event.description, `${event.workspace} · Avenoir`].filter(Boolean).join("\n\n"),
  ...(event.location ? { location: event.location } : {}),
  start: event.allDay
    ? { date: zonedDate(event.startAt, owner.timezone) }
    : { dateTime: event.startAt.toISOString() },
  end: event.allDay
    ? { date: shiftDate(zonedDate(event.endAt, owner.timezone), 1) }
    : { dateTime: event.endAt.toISOString() },
  status: event.status === "tentative" ? "tentative" : "confirmed",
  extendedProperties: { private: { avenoirEventId: event.id } },
  reminders:
    owner.reminderMinutes > 0
      ? { useDefault: false, overrides: [{ method: "popup", minutes: Math.min(owner.reminderMinutes, 40320) }] }
      : { useDefault: false },
  source: { title: "Avenoir", url: `${appUrl}/calendar` },
});

const hashOf = (body: ExportBody) => createHash("sha256").update(JSON.stringify(body)).digest("hex");

const ensureExportCalendar = async (integration: CalendarIntegration, owner: Owner) => {
  if (integration.exportCalendarId) {
    try {
      await googleApi(integration, `/calendars/${encodeURIComponent(integration.exportCalendarId)}`);
      return integration.exportCalendarId;
    } catch (err) {
      if (!(err instanceof GoogleApiError) || (err.status !== 404 && err.status !== 410)) throw err;
      await db.delete(exportedEvents).where(eq(exportedEvents.integrationId, integration.id));
    }
  }
  const created = await googleApi<{ id: string }>(integration, "/calendars", {
    method: "POST",
    body: {
      summary: "Avenoir",
      description: "Vos événements Avenoir, synchronisés automatiquement. Les modifications se font dans Avenoir.",
      timeZone: owner.timezone,
    },
  });
  await db
    .update(calendarIntegrations)
    .set({ exportCalendarId: created.id })
    .where(eq(calendarIntegrations.id, integration.id));
  integration.exportCalendarId = created.id;
  return created.id;
};

const exportEvents = async (integration: CalendarIntegration, owner: Owner) => {
  const calendarId = await ensureExportCalendar(integration, owner);
  const now = Date.now();
  const rows = await db
    .select({
      id: events.id,
      title: events.title,
      description: events.description,
      location: events.location,
      startAt: events.startAt,
      endAt: events.endAt,
      allDay: events.allDay,
      status: events.status,
      workspace: workspaces.name,
    })
    .from(eventAttendees)
    .innerJoin(events, eq(events.id, eventAttendees.eventId))
    .innerJoin(workspaces, eq(workspaces.id, events.workspaceId))
    .innerJoin(
      workspaceMembers,
      and(eq(workspaceMembers.workspaceId, events.workspaceId), eq(workspaceMembers.userId, integration.userId)),
    )
    .where(
      and(
        eq(eventAttendees.userId, integration.userId),
        eq(events.source, "avenoir"),
        ne(events.status, "cancelled"),
        gte(events.endAt, new Date(now - EXPORT_PAST_DAYS * DAY_MS)),
        lte(events.startAt, new Date(now + EXPORT_FUTURE_DAYS * DAY_MS)),
      ),
    )
    .limit(2000);

  const mapped = await db.select().from(exportedEvents).where(eq(exportedEvents.integrationId, integration.id));
  const byEvent = new Map(mapped.map((m) => [m.eventId, m]));
  const wanted = new Set(rows.map((r) => r.id));
  const path = `/calendars/${encodeURIComponent(calendarId)}/events`;
  let writes = 0;

  for (const row of rows) {
    if (writes >= MAX_EXPORT_WRITES) break;
    const body = exportBody(row, owner);
    const hash = hashOf(body);
    const current = byEvent.get(row.id);
    if (current?.hash === hash) continue;
    writes += 1;

    let externalId = current?.externalId;
    if (externalId) {
      try {
        await googleApi(integration, `${path}/${encodeURIComponent(externalId)}`, { method: "PUT", body });
      } catch (err) {
        if (!(err instanceof GoogleApiError) || (err.status !== 404 && err.status !== 410)) throw err;
        externalId = undefined;
      }
    }
    if (!externalId) {
      const created = await googleApi<{ id: string }>(integration, path, { method: "POST", body });
      externalId = created.id;
    }
    await db
      .insert(exportedEvents)
      .values({ integrationId: integration.id, eventId: row.id, externalId, hash })
      .onConflictDoUpdate({
        target: [exportedEvents.integrationId, exportedEvents.eventId],
        set: { externalId, hash, updatedAt: new Date() },
      });
  }

  for (const stale of mapped.filter((m) => !wanted.has(m.eventId))) {
    if (writes >= MAX_EXPORT_WRITES) break;
    writes += 1;
    try {
      await googleApi(integration, `${path}/${encodeURIComponent(stale.externalId)}`, { method: "DELETE" });
    } catch (err) {
      if (!(err instanceof GoogleApiError) || (err.status !== 404 && err.status !== 410)) throw err;
    }
    await db
      .delete(exportedEvents)
      .where(and(eq(exportedEvents.integrationId, integration.id), eq(exportedEvents.eventId, stale.eventId)));
  }
  return writes;
};

const claim = async (integrationId: string) => {
  const [row] = await db
    .update(calendarIntegrations)
    .set({ syncStartedAt: new Date() })
    .where(
      and(
        eq(calendarIntegrations.id, integrationId),
        eq(calendarIntegrations.status, "active"),
        or(
          isNull(calendarIntegrations.syncStartedAt),
          lt(calendarIntegrations.syncStartedAt, new Date(Date.now() - LOCK_TTL_MS)),
        ),
      ),
    )
    .returning();
  return row ?? null;
};

export type SyncMode = "full" | "export";

const queued = new Map<string, SyncMode>();

const queueRerun = async (integrationId: string, mode: SyncMode) => {
  const busy = await db.query.calendarIntegrations.findFirst({
    where: and(
      eq(calendarIntegrations.id, integrationId),
      eq(calendarIntegrations.status, "active"),
    ),
    columns: { syncStartedAt: true },
  });
  if (!busy?.syncStartedAt) return;
  queued.set(integrationId, queued.get(integrationId) === "full" ? "full" : mode);
};

const runQueued = (integrationId: string) => {
  const mode = queued.get(integrationId);
  if (!mode) return;
  queued.delete(integrationId);
  syncIntegration(integrationId, mode).catch((err) => {
    logger.warn({ err, integrationId }, "Synchronisation Google en attente échouée");
  });
};

export const syncIntegration = async (
  integrationId: string,
  mode: SyncMode = "full",
  { queueIfBusy = true }: { queueIfBusy?: boolean } = {},
): Promise<boolean> => {
  const integration = await claim(integrationId);
  if (!integration) {
    if (queueIfBusy) await queueRerun(integrationId, mode);
    return false;
  }
  try {
    const owner = await ownerContext(integration.userId);
    if (mode === "full") {
      await ensureGoogleCategory(owner.workspaceId);
      await refreshCalendarList(integration);
      const calendars = await db
        .select()
        .from(externalCalendars)
        .where(eq(externalCalendars.integrationId, integration.id));
      const selected = calendars.filter((c) => c.selected);
      const unselected = calendars.filter((c) => !c.selected).map((c) => c.id);
      if (unselected.length > 0) await db.delete(events).where(inArray(events.externalCalendarId, unselected));
      for (const calendar of selected) await importCalendar(integration, calendar, owner);
    }
    await exportEvents(integration, owner);
    const syncedAt = new Date();
    await db
      .update(calendarIntegrations)
      .set({
        ...(mode === "full" ? { lastSyncedAt: syncedAt } : {}),
        lastError: null,
        syncStartedAt: null,
      })
      .where(eq(calendarIntegrations.id, integration.id));
    if (mode === "full") {
      emitToUser(integration.userId, "calendar:synced", {
        workspaceId: owner.workspaceId,
        syncedAt,
      });
    }
    runQueued(integration.id);
    return true;
  } catch (err) {
    const revoked = err instanceof GoogleAuthRevokedError;
    const forbidden = err instanceof GoogleApiError && err.status === 403 && err.reason !== "rateLimitExceeded" && err.reason !== "userRateLimitExceeded";
    const message = revoked
      ? "L'accès à Google Calendar a été révoqué. Reconnectez votre compte."
      : forbidden
        ? "Permissions Google Calendar insuffisantes. Reconnectez votre compte."
        : "La synchronisation a échoué, nouvel essai automatique bientôt.";
    if (!revoked && !forbidden) logger.warn({ err: err instanceof Error ? err.message : err, integrationId }, "Synchronisation Google échouée");
    await db
      .update(calendarIntegrations)
      .set({
        lastError: message,
        syncStartedAt: null,
        ...(revoked ? { status: "revoked" as const } : forbidden ? { status: "error" as const } : {}),
      })
      .where(eq(calendarIntegrations.id, integration.id));
    if (revoked || forbidden) queued.delete(integration.id);
    else runQueued(integration.id);
    return false;
  }
};

const pendingExports = new Map<string, ReturnType<typeof setTimeout>>();
const EXPORT_DEBOUNCE_MS = 5_000;

export const scheduleCalendarExport = (userIds: (string | null | undefined)[]) => {
  for (const userId of new Set(userIds.filter((id): id is string => Boolean(id)))) {
    clearTimeout(pendingExports.get(userId));
    pendingExports.set(
      userId,
      setTimeout(async () => {
        pendingExports.delete(userId);
        try {
          const integration = await db.query.calendarIntegrations.findFirst({
            where: and(
              eq(calendarIntegrations.userId, userId),
              eq(calendarIntegrations.provider, "google"),
              eq(calendarIntegrations.status, "active"),
            ),
            columns: { id: true },
          });
          if (integration) await syncIntegration(integration.id, "export");
        } catch (err) {
          logger.warn({ err, userId }, "Export Google Calendar échoué");
        }
      }, EXPORT_DEBOUNCE_MS),
    );
  }
};

export const runCalendarSyncs = async () => {
  const due = await db
    .select({ id: calendarIntegrations.id })
    .from(calendarIntegrations)
    .where(
      and(
        eq(calendarIntegrations.status, "active"),
        or(
          isNull(calendarIntegrations.lastSyncedAt),
          lt(calendarIntegrations.lastSyncedAt, new Date(Date.now() - 5 * 60_000)),
        ),
      ),
    )
    .orderBy(sql`${calendarIntegrations.lastSyncedAt} NULLS FIRST`)
    .limit(20);
  for (const { id } of due) await syncIntegration(id, "full", { queueIfBusy: false });
  return due.length;
};
