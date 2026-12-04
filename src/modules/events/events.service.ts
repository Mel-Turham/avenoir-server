import { and, asc, count, desc, eq, exists, ilike, inArray, lt, sql } from "drizzle-orm";
import { db } from "@/config/db";
import { HttpError } from "@/lib/http-error";
import { pageMeta, pageOffset } from "@/lib/pagination";
import { canOrOwns } from "@/lib/permissions";
import {
  type CalendarEvent,
  categories,
  eventAttendees,
  events,
  type WorkspaceMember,
  workspaceMembers,
} from "@/models";
import { toEvent } from "@/modules/events/events.mapper";
import {
  type CreateEventInput,
  END_BEFORE_START,
  type EventListQuery,
  endsAfterStart,
  type UpdateEventInput,
} from "@/modules/events/events.schema";
import { scheduleCalendarExport } from "@/modules/integrations/calendar/calendar.sync";
import { getAccess } from "@/modules/workspaces/workspaces.service";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const EVENT_NOT_FOUND = "Événement introuvable";

const fieldError = (field: string, message: string) =>
  new HttpError(422, message, [{ source: "body", field, message }]);

export const canEdit = (
  event: Pick<CalendarEvent, "createdById" | "source">,
  userId: string,
  membership: WorkspaceMember,
) =>
  event.source === "avenoir" &&
  canOrOwns(membership.role, "events:edit:any", event.createdById, userId);

const READ_ONLY_EXTERNAL =
  "Cet événement vient de Google Calendar : modifiez-le directement dans Google Calendar.";

const assertWritable = (event: Pick<CalendarEvent, "source">) => {
  if (event.source !== "avenoir") throw new HttpError(403, READ_ONLY_EXTERNAL);
};

export const loadAttendees = async (eventIds: string[]) => {
  const map = new Map<string, string[]>();
  if (eventIds.length === 0) return map;
  const rows = await db
    .select({ eventId: eventAttendees.eventId, userId: eventAttendees.userId })
    .from(eventAttendees)
    .innerJoin(events, eq(events.id, eventAttendees.eventId))
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, events.workspaceId),
        eq(workspaceMembers.userId, eventAttendees.userId),
      ),
    )
    .where(inArray(eventAttendees.eventId, eventIds))
    .orderBy(asc(workspaceMembers.joinedAt));
  for (const row of rows) {
    map.set(row.eventId, [...(map.get(row.eventId) ?? []), row.userId]);
  }
  return map;
};

const getEventOrThrow = async (workspaceId: string, eventId: string) => {
  const event = await db.query.events.findFirst({
    where: and(eq(events.workspaceId, workspaceId), eq(events.id, eventId)),
  });
  if (!event) throw new HttpError(404, EVENT_NOT_FOUND);
  return event;
};

const assertCategory = async (workspaceId: string, categoryId: string) => {
  const category = await db.query.categories.findFirst({
    where: and(
      eq(categories.workspaceId, workspaceId),
      eq(categories.id, categoryId),
    ),
    columns: { id: true },
  });
  if (!category) {
    throw fieldError("categoryId", "Cette catégorie n'existe pas dans l'espace.");
  }
};

const firstCategoryId = async (workspaceId: string) => {
  const [category] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.workspaceId, workspaceId))
    .orderBy(asc(categories.position))
    .limit(1);
  if (!category) {
    throw fieldError("categoryId", "L'espace n'a aucune catégorie.");
  }
  return category.id;
};

const assertAttendees = async (workspaceId: string, attendeeIds: string[]) => {
  if (attendeeIds.length === 0) return;
  const members = await db
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        inArray(workspaceMembers.userId, attendeeIds),
      ),
    );
  const known = new Set(members.map((m) => m.userId));
  const unknown = attendeeIds.filter((id) => !known.has(id));
  if (unknown.length > 0) {
    throw new HttpError(
      422,
      "Certains participants ne font pas partie de l'espace.",
      attendeeIds.flatMap((id, index) =>
        known.has(id)
          ? []
          : [
              {
                source: "body" as const,
                field: `attendeeIds.${index}`,
                message: "Ce membre ne fait pas partie de l'espace.",
              },
            ],
      ),
    );
  }
};

const replaceAttendees = async (tx: Tx, eventId: string, attendeeIds: string[]) => {
  await tx.delete(eventAttendees).where(eq(eventAttendees.eventId, eventId));
  if (attendeeIds.length > 0) {
    await tx
      .insert(eventAttendees)
      .values(attendeeIds.map((userId) => ({ eventId, userId })));
  }
};

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

export const effectiveEnd = sql`CASE WHEN ${events.allDay} THEN ${events.endAt} + interval '1 day' ELSE ${events.endAt} END`;

export const listEventsService = async (
  userId: string,
  workspaceId: string,
  { page, limit, from, to, attendeeId, categoryId, status, q }: EventListQuery,
) => {
  const { membership } = await getAccess(workspaceId, userId);

  const where = and(
    eq(events.workspaceId, workspaceId),
    to ? lt(events.startAt, new Date(to)) : undefined,
    from
      ? sql`${effectiveEnd} > ${new Date(from).toISOString()}::timestamptz`
      : undefined,
    categoryId ? eq(events.categoryId, categoryId) : undefined,
    status ? eq(events.status, status) : undefined,
    q ? ilike(events.title, `%${escapeLike(q)}%`) : undefined,
    attendeeId
      ? exists(
          db
            .select({ one: sql`1` })
            .from(eventAttendees)
            .where(
              and(
                eq(eventAttendees.eventId, events.id),
                eq(eventAttendees.userId, attendeeId),
              ),
            ),
        )
      : undefined,
  );

  const [rows, [totalRow]] = await Promise.all([
    db
      .select()
      .from(events)
      .where(where)
      .orderBy(asc(events.startAt), desc(events.allDay), asc(events.id))
      .limit(limit)
      .offset(pageOffset({ page, limit })),
    db.select({ value: count() }).from(events).where(where),
  ]);

  const attendees = await loadAttendees(rows.map((r) => r.id));
  return {
    events: rows.map((event) =>
      toEvent(event, attendees.get(event.id) ?? [], canEdit(event, userId, membership)),
    ),
    pagination: pageMeta({ page, limit }, totalRow?.value ?? 0),
  };
};

const present = async (event: CalendarEvent, userId: string, membership: WorkspaceMember) => {
  const attendees = await loadAttendees([event.id]);
  return toEvent(event, attendees.get(event.id) ?? [], canEdit(event, userId, membership));
};

export const getEventService = async (
  userId: string,
  workspaceId: string,
  eventId: string,
) => {
  const { membership } = await getAccess(workspaceId, userId);
  return present(await getEventOrThrow(workspaceId, eventId), userId, membership);
};

export const createEventService = async (
  userId: string,
  workspaceId: string,
  input: CreateEventInput,
) => {
  const { membership } = await getAccess(workspaceId, userId);

  const categoryId = input.categoryId ?? (await firstCategoryId(workspaceId));
  if (input.categoryId) await assertCategory(workspaceId, categoryId);
  const attendeeIds = input.attendeeIds ?? [userId];
  await assertAttendees(workspaceId, attendeeIds);

  const event = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(events)
      .values({
        workspaceId,
        title: input.title,
        description: input.description ?? null,
        location: input.location ?? null,
        startAt: new Date(input.start),
        endAt: new Date(input.end),
        allDay: input.allDay,
        categoryId,
        status: input.status,
        createdById: userId,
      })
      .returning();
    if (!created) throw new HttpError(500, "Impossible de créer l'événement");
    await replaceAttendees(tx, created.id, attendeeIds);
    return created;
  });

  scheduleCalendarExport(attendeeIds);
  return present(event, userId, membership);
};

export const updateEventService = async (
  userId: string,
  workspaceId: string,
  eventId: string,
  { start, end, attendeeIds, ...fields }: UpdateEventInput,
) => {
  const { membership } = await getAccess(workspaceId, userId);
  const current = await getEventOrThrow(workspaceId, eventId);
  assertWritable(current);
  if (!canEdit(current, userId, membership)) {
    throw new HttpError(
      403,
      "Seuls la personne qui a créé l'événement, l'owner et les admins peuvent le modifier.",
    );
  }
  const previousAttendees = (await loadAttendees([eventId])).get(eventId) ?? [];

  const startAt = start ? new Date(start) : current.startAt;
  const endAt = end ? new Date(end) : current.endAt;
  const allDay = fields.allDay ?? current.allDay;
  if (!endsAfterStart(startAt.toISOString(), endAt.toISOString(), allDay)) {
    throw fieldError(end ? "end" : "start", END_BEFORE_START);
  }
  if (fields.categoryId) await assertCategory(workspaceId, fields.categoryId);
  if (attendeeIds) await assertAttendees(workspaceId, attendeeIds);

  const event = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(events)
      .set({ ...fields, startAt, endAt })
      .where(and(eq(events.workspaceId, workspaceId), eq(events.id, eventId)))
      .returning();
    if (!updated) throw new HttpError(404, EVENT_NOT_FOUND);
    if (attendeeIds) await replaceAttendees(tx, eventId, attendeeIds);
    return updated;
  });

  scheduleCalendarExport([...previousAttendees, ...(attendeeIds ?? [])]);
  return present(event, userId, membership);
};

export const deleteEventService = async (
  userId: string,
  workspaceId: string,
  eventId: string,
) => {
  const { membership } = await getAccess(workspaceId, userId);
  const current = await getEventOrThrow(workspaceId, eventId);
  assertWritable(current);
  if (!canEdit(current, userId, membership)) {
    throw new HttpError(
      403,
      "Seuls la personne qui a créé l'événement, l'owner et les admins peuvent le supprimer.",
    );
  }
  const attendees = (await loadAttendees([eventId])).get(eventId) ?? [];
  await db
    .delete(events)
    .where(and(eq(events.workspaceId, workspaceId), eq(events.id, eventId)));
  scheduleCalendarExport(attendees);
};
