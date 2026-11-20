import { and, asc, count, eq, gt, gte, inArray, lt, lte, ne } from "drizzle-orm";
import { db } from "@/config/db";
import { type PaginationQuery, pageMeta, pageOffset } from "@/lib/pagination";
import { DAY, zonedDate, zonedWeek } from "@/lib/zoned-date";
import {
  type CalendarEvent,
  categories,
  eventAttendees,
  events,
  tasks,
  userSettings,
  users,
  workspaceMembers,
} from "@/models";
import { toEvent } from "@/modules/events/events.mapper";
import { getAccess } from "@/modules/workspaces/workspaces.service";

export const WEEKLY_CAPACITY_MINUTES = 35 * 60;
const LEGACY_LEAVE_CATEGORY_ID = "cat-leave";
const LEAVE_CATEGORY_NAME = /^(conges?|vacances?|absences?)$/;

const normalizeName = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase();

const leaveCategoryIds = async (workspaceId: string) => {
  const rows = await db
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .where(eq(categories.workspaceId, workspaceId));
  return new Set(
    rows
      .filter(
        (c) =>
          c.id === LEGACY_LEAVE_CATEGORY_ID ||
          LEAVE_CATEGORY_NAME.test(normalizeName(c.name)),
      )
      .map((c) => c.id),
  );
};

const minutesOf = (event: Pick<CalendarEvent, "allDay" | "startAt" | "endAt">) =>
  event.allDay ? 0 : Math.round((event.endAt.getTime() - event.startAt.getTime()) / 60000);

const attendedEvents = (workspaceId: string, memberIds: string[]) =>
  and(
    eq(events.workspaceId, workspaceId),
    ne(events.status, "cancelled"),
    inArray(eventAttendees.userId, memberIds),
  );

export type ViewerContext = Awaited<ReturnType<typeof viewerContext>>;

export const viewerContext = async (userId: string, workspaceId: string) => {
  const { membership } = await getAccess(workspaceId, userId);
  const [viewer, settings] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, userId), columns: { timezone: true } }),
    db.query.userSettings.findFirst({
      where: eq(userSettings.userId, userId),
      columns: { weekStartsOn: true },
    }),
  ]);
  const timeZone = viewer?.timezone ?? "Europe/Paris";
  const now = new Date();
  return {
    userId,
    workspaceId,
    membership,
    timeZone,
    now,
    week: zonedWeek(now, timeZone, settings?.weekStartsOn ?? 1),
  };
};

export const computeMemberStats = async (
  ctx: ViewerContext,
  members: { id: string; status: "available" | "busy" | "away" }[],
) => {
  const { workspaceId, userId, membership, timeZone, now, week } = ctx;
  const memberIds = members.map((m) => m.id);
  if (memberIds.length === 0) return [];
  const leaveIds = await leaveCategoryIds(workspaceId);

  const select = { event: events, memberId: eventAttendees.userId };
  const fromAttendees = () =>
    db.select(select).from(eventAttendees).innerJoin(events, eq(events.id, eventAttendees.eventId));

  const [weekRows, nowRows, nextRows, taskRows] = await Promise.all([
    fromAttendees().where(
      and(attendedEvents(workspaceId, memberIds), gte(events.startAt, week.start), lt(events.startAt, week.end)),
    ),
    fromAttendees().where(
      and(
        attendedEvents(workspaceId, memberIds),
        lte(events.startAt, new Date(now.getTime() + DAY)),
        gte(events.endAt, new Date(now.getTime() - 2 * DAY)),
      ),
    ),
    db
      .selectDistinctOn([eventAttendees.userId], select)
      .from(eventAttendees)
      .innerJoin(events, eq(events.id, eventAttendees.eventId))
      .where(and(attendedEvents(workspaceId, memberIds), eq(events.allDay, false), gt(events.startAt, now)))
      .orderBy(eventAttendees.userId, asc(events.startAt), asc(events.id)),
    db
      .select({ assigneeId: tasks.assigneeId, completed: tasks.completed, value: count() })
      .from(tasks)
      .where(and(eq(tasks.workspaceId, workspaceId), inArray(tasks.assigneeId, memberIds)))
      .groupBy(tasks.assigneeId, tasks.completed),
  ]);

  const nextEvents = nextRows.map((r) => r.event);
  const nextAttendees = new Map<string, string[]>();
  if (nextEvents.length > 0) {
    const rows = await db
      .select({ eventId: eventAttendees.eventId, userId: eventAttendees.userId })
      .from(eventAttendees)
      .innerJoin(
        workspaceMembers,
        and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, eventAttendees.userId)),
      )
      .where(inArray(eventAttendees.eventId, nextEvents.map((e) => e.id)))
      .orderBy(asc(workspaceMembers.joinedAt));
    for (const row of rows) {
      nextAttendees.set(row.eventId, [...(nextAttendees.get(row.eventId) ?? []), row.userId]);
    }
  }
  const editable = (event: CalendarEvent) =>
    event.createdById === userId || membership.role === "owner" || membership.role === "admin";

  const stats = members.map((member) => {
    const weekEvents = weekRows.filter((r) => r.memberId === member.id).map((r) => r.event);
    const around = nowRows.filter((r) => r.memberId === member.id).map((r) => r.event);

    const onLeave = around.some(
      (e) =>
        e.allDay &&
        leaveIds.has(e.categoryId) &&
        zonedDate(e.startAt, timeZone) <= week.today &&
        zonedDate(e.endAt, timeZone) >= week.today,
    );
    const current = around.find((e) => !e.allDay && e.startAt <= now && e.endAt > now);
    const next = nextRows.find((r) => r.memberId === member.id)?.event ?? null;

    const weekMinutes = weekEvents.reduce((sum, e) => sum + minutesOf(e), 0);
    const dailyMinutes = week.days.map((day) =>
      weekEvents
        .filter((e) => zonedDate(e.startAt, timeZone) === day)
        .reduce((sum, e) => sum + minutesOf(e), 0),
    );
    const memberTasks = taskRows.filter((r) => r.assigneeId === member.id);
    const openTasks = memberTasks.filter((r) => !r.completed).reduce((sum, r) => sum + r.value, 0);
    const totalTasks = memberTasks.reduce((sum, r) => sum + r.value, 0);

    return {
      memberId: member.id,
      status: onLeave ? ("away" as const) : current ? ("busy" as const) : member.status,
      activity: onLeave ? "En congé" : (current?.title ?? null),
      weekEvents: weekEvents.length,
      weekMinutes,
      load: Math.min(Math.round((weekMinutes / WEEKLY_CAPACITY_MINUTES) * 100), 100),
      openTasks,
      totalTasks,
      nextEvent: next ? toEvent(next, nextAttendees.get(next.id) ?? [], editable(next)) : null,
      dailyMinutes,
    };
  });

  return stats;
};

export const teamStatsService = async (
  userId: string,
  workspaceId: string,
  page: PaginationQuery,
) => {
  const ctx = await viewerContext(userId, workspaceId);
  const memberWhere = eq(workspaceMembers.workspaceId, workspaceId);
  const [members, total] = await Promise.all([
    db
      .select({ id: users.id, status: users.status })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(memberWhere)
      .orderBy(asc(workspaceMembers.joinedAt), asc(workspaceMembers.userId))
      .limit(page.limit)
      .offset(pageOffset(page)),
    db.$count(workspaceMembers, memberWhere),
  ]);

  return {
    stats: await computeMemberStats(ctx, members),
    week: { start: ctx.week.start, end: ctx.week.end, days: ctx.week.days },
    pagination: pageMeta(page, total),
  };
};
