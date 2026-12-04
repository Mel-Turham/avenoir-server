import { createHash } from "node:crypto";
import { and, eq, gte, inArray, isNull, lt, lte, max, ne, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/config/db";
import { logger } from "@/lib/logger";
import { emitToUser } from "@/lib/realtime";
import { shiftDate, zonedMidnight } from "@/lib/zoned-date";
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
import type {
  CalendarProvider,
  CalendarProviderName,
  RemoteEvent,
  RemoteInstant,
} from "@/modules/integrations/calendar/calendar.provider";
import { googleCalendarProvider } from "@/modules/integrations/google/google.calendar";
import { outlookCalendarProvider } from "@/modules/integrations/outlook/outlook.calendar";

const DAY_MS = 24 * 60 * 60 * 1000;
const IMPORT_PAST_DAYS = 90;
const IMPORT_FUTURE_DAYS = 365;
const EXPORT_PAST_DAYS = 30;
const EXPORT_FUTURE_DAYS = 365;
const MAX_EVENTS_PER_CALENDAR = 2500;
const MAX_EXPORT_WRITES = 300;
const LOCK_TTL_MS = 10 * 60 * 1000;
const UPSERT_BATCH = 200;

const PROVIDERS: Record<CalendarProviderName, CalendarProvider> = {
  google: googleCalendarProvider,
  outlook: outlookCalendarProvider,
};

export const calendarProvider = (name: CalendarProviderName) => PROVIDERS[name];

const providerOf = (integration: CalendarIntegration) => PROVIDERS[integration.provider];

const clip = (value: string | undefined | null, max: number) => {
  const text = value?.trim();
  return text ? text.slice(0, max) : null;
};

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

const ensureCategory = async (provider: CalendarProvider, workspaceId: string) => {
  const [last] = await db
    .select({ value: max(categories.position) })
    .from(categories)
    .where(eq(categories.workspaceId, workspaceId));
  await db
    .insert(categories)
    .values({
      workspaceId,
      id: provider.category.id,
      name: provider.category.name,
      color: provider.category.color,
      description: provider.category.description,
      position: (last?.value ?? 0) + 1024,
    })
    .onConflictDoNothing();
};

const refreshCalendarList = async (provider: CalendarProvider, integration: CalendarIntegration) => {
  const visible = (await provider.listCalendars(integration)).filter(
    (c) => c.externalId !== integration.exportCalendarId,
  );
  const existing = await db
    .select({ externalId: externalCalendars.externalId })
    .from(externalCalendars)
    .where(eq(externalCalendars.integrationId, integration.id));
  const known = new Set(existing.map((c) => c.externalId));

  for (const entry of visible) {
    const externalId = entry.externalId.slice(0, 255);
    const values = { name: entry.name.slice(0, 255), color: entry.color, primary: entry.primary };
    await db
      .insert(externalCalendars)
      .values({
        integrationId: integration.id,
        externalId,
        selected: !known.has(externalId) && entry.primary,
        ...values,
      })
      .onConflictDoUpdate({
        target: [externalCalendars.integrationId, externalCalendars.externalId],
        set: values,
      });
  }

  const ids = visible.map((c) => c.externalId.slice(0, 255));
  await db
    .delete(externalCalendars)
    .where(
      and(
        eq(externalCalendars.integrationId, integration.id),
        ids.length > 0 ? notInArray(externalCalendars.externalId, ids) : undefined,
      ),
    );
};

const toLocalInstant = (value: RemoteInstant, timeZone: string, isEnd: boolean) => {
  if ("at" in value) return { at: value.at, allDay: false };
  const day = isEnd ? shiftDate(value.date, -1) : value.date;
  return { at: zonedMidnight(day, timeZone), allDay: true };
};

const toLocalEvent = (
  provider: CalendarProvider,
  event: RemoteEvent,
  calendar: ExternalCalendar,
  owner: Owner,
  userId: string,
) => {
  const start = toLocalInstant(event.start, owner.timezone, false);
  const end = toLocalInstant(event.end, owner.timezone, true);
  if (Number.isNaN(start.at.getTime()) || Number.isNaN(end.at.getTime())) return null;

  const allDay = start.allDay;
  let endAt = end.at;
  if (allDay && endAt < start.at) endAt = start.at;
  if (!allDay && endAt <= start.at) endAt = new Date(start.at.getTime() + 60_000);

  return {
    workspaceId: owner.workspaceId,
    title: clip(event.title, 200) ?? "(Sans titre)",
    description: clip(event.description, 5000),
    location: clip(event.location, 200),
    startAt: start.at,
    endAt,
    allDay,
    categoryId: provider.category.id,
    status: event.tentative ? ("tentative" as const) : ("confirmed" as const),
    source: provider.name,
    externalCalendarId: calendar.id,
    externalId: event.externalId.slice(0, 1024),
    externalUrl: event.url,
    createdById: userId,
  };
};

const importCalendar = async (
  provider: CalendarProvider,
  integration: CalendarIntegration,
  calendar: ExternalCalendar,
  owner: Owner,
) => {
  const now = Date.now();
  const { events: fetched, complete } = await provider.listEvents(integration, calendar.externalId, {
    from: new Date(now - IMPORT_PAST_DAYS * DAY_MS),
    to: new Date(now + IMPORT_FUTURE_DAYS * DAY_MS),
    maxEvents: MAX_EVENTS_PER_CALENDAR,
  });

  const rows = fetched.flatMap((e) => {
    const row = toLocalEvent(provider, e, calendar, owner, integration.userId);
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

const hashOf = (body: Record<string, unknown>) => createHash("sha256").update(JSON.stringify(body)).digest("hex");

const ensureExportCalendar = async (provider: CalendarProvider, integration: CalendarIntegration, owner: Owner) => {
  if (integration.exportCalendarId) {
    if (await provider.exportCalendarExists(integration, integration.exportCalendarId)) {
      return integration.exportCalendarId;
    }
    await db.delete(exportedEvents).where(eq(exportedEvents.integrationId, integration.id));
  }
  const created = await provider.createExportCalendar(integration, owner.timezone);
  await db
    .update(calendarIntegrations)
    .set({ exportCalendarId: created })
    .where(eq(calendarIntegrations.id, integration.id));
  integration.exportCalendarId = created;
  return created;
};

const exportEvents = async (provider: CalendarProvider, integration: CalendarIntegration, owner: Owner) => {
  const calendarId = await ensureExportCalendar(provider, integration, owner);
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
  const context = { timezone: owner.timezone, reminderMinutes: owner.reminderMinutes };
  let writes = 0;

  for (const row of rows) {
    if (writes >= MAX_EXPORT_WRITES) break;
    const body = provider.exportBody(row, context);
    const hash = hashOf(body);
    const current = byEvent.get(row.id);
    if (current?.hash === hash) continue;
    writes += 1;

    let externalId = current?.externalId;
    if (externalId && !(await provider.updateEvent(integration, calendarId, externalId, body))) {
      externalId = undefined;
    }
    externalId ??= await provider.createEvent(integration, calendarId, body);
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
    await provider.deleteEvent(integration, calendarId, stale.externalId);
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
    where: and(eq(calendarIntegrations.id, integrationId), eq(calendarIntegrations.status, "active")),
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
    logger.warn({ err, integrationId }, "Synchronisation d'agenda en attente échouée");
  });
};

const failureMessage = (provider: CalendarProvider, failure: "revoked" | "forbidden" | "other") =>
  failure === "revoked"
    ? `L'accès à ${provider.label} a été révoqué. Reconnectez votre compte.`
    : failure === "forbidden"
      ? `Permissions ${provider.label} insuffisantes. Reconnectez votre compte.`
      : "La synchronisation a échoué, nouvel essai automatique bientôt.";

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
  const provider = providerOf(integration);
  try {
    if (!provider.enabled()) throw new Error(`${provider.label} n'est pas configuré sur le serveur`);
    const owner = await ownerContext(integration.userId);
    if (mode === "full") {
      await ensureCategory(provider, owner.workspaceId);
      await refreshCalendarList(provider, integration);
      const calendars = await db
        .select()
        .from(externalCalendars)
        .where(eq(externalCalendars.integrationId, integration.id));
      const selected = calendars.filter((c) => c.selected);
      const unselected = calendars.filter((c) => !c.selected).map((c) => c.id);
      if (unselected.length > 0) await db.delete(events).where(inArray(events.externalCalendarId, unselected));
      for (const calendar of selected) await importCalendar(provider, integration, calendar, owner);
    }
    await exportEvents(provider, integration, owner);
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
      emitToUser(integration.userId, "calendar:synced", { workspaceId: owner.workspaceId, syncedAt });
    }
    runQueued(integration.id);
    return true;
  } catch (err) {
    const failure = provider.classifyError(err);
    if (failure === "other") {
      logger.warn(
        { err: err instanceof Error ? err.message : err, integrationId, provider: provider.name },
        "Synchronisation d'agenda échouée",
      );
    }
    await db
      .update(calendarIntegrations)
      .set({
        lastError: failureMessage(provider, failure),
        syncStartedAt: null,
        ...(failure === "revoked"
          ? { status: "revoked" as const }
          : failure === "forbidden"
            ? { status: "error" as const }
            : {}),
      })
      .where(eq(calendarIntegrations.id, integration.id));
    if (failure === "other") runQueued(integration.id);
    else queued.delete(integration.id);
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
          const integrations = await db
            .select({ id: calendarIntegrations.id })
            .from(calendarIntegrations)
            .where(and(eq(calendarIntegrations.userId, userId), eq(calendarIntegrations.status, "active")));
          for (const integration of integrations) await syncIntegration(integration.id, "export");
        } catch (err) {
          logger.warn({ err, userId }, "Export d'agenda échoué");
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
