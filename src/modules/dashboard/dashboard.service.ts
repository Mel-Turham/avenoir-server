import { and, asc, count, desc, eq, gt, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { db } from "@/config/db";
import { type PaginationQuery, pageMeta, pageOffset } from "@/lib/pagination";
import { shiftDate, zonedDate, zonedMidnight } from "@/lib/zoned-date";
import {
  type CalendarEvent,
  categories,
  eventAttendees,
  events,
  tasks,
  users,
  workspaceMembers,
} from "@/models";
import { toEvent } from "@/modules/events/events.mapper";
import { canEdit, effectiveEnd, loadAttendees } from "@/modules/events/events.service";
import { toTask } from "@/modules/tasks/tasks.mapper";
import { computeMemberStats, viewerContext } from "@/modules/team/team.service";

export const PRIORITY_TASKS_LIMIT = 8;

const priorityRank = sql`CASE ${tasks.priority} WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END`;

const minutesOf = (event: Pick<CalendarEvent, "allDay" | "startAt" | "endAt">) =>
  event.allDay ? 0 : Math.round((event.endAt.getTime() - event.startAt.getTime()) / 60000);

const present = async (
  list: CalendarEvent[],
  userId: string,
  membership: Parameters<typeof canEdit>[2],
) => {
  const attendees = await loadAttendees(list.map((e) => e.id));
  return list.map((event) =>
    toEvent(event, attendees.get(event.id) ?? [], canEdit(event, userId, membership)),
  );
};

export const dashboardService = async (userId: string, workspaceId: string) => {
  const ctx = await viewerContext(userId, workspaceId);
  const { now, timeZone, week, membership } = ctx;
  const todayStart = zonedMidnight(week.today, timeZone);
  const todayEnd = zonedMidnight(shiftDate(week.today, 1), timeZone);

  const members = await db
    .select({ id: users.id, status: users.status })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(eq(workspaceMembers.workspaceId, workspaceId))
    .orderBy(asc(workspaceMembers.joinedAt), asc(workspaceMembers.userId));

  const taskWhere = eq(tasks.workspaceId, workspaceId);
  const [memberStats, todayRows, taskCounts, priorityRows] = await Promise.all([
    computeMemberStats(ctx, members),
    db
      .select({ event: events })
      .from(eventAttendees)
      .innerJoin(events, eq(events.id, eventAttendees.eventId))
      .where(
        and(
          eq(events.workspaceId, workspaceId),
          eq(eventAttendees.userId, userId),
          ne(events.status, "cancelled"),
          lt(events.startAt, todayEnd),
          sql`${effectiveEnd} > ${todayStart.toISOString()}::timestamptz`,
        ),
      )
      .orderBy(desc(events.allDay), asc(events.startAt), asc(events.id)),
    db
      .select({ completed: tasks.completed, value: count() })
      .from(tasks)
      .where(taskWhere)
      .groupBy(tasks.completed),
    db
      .select()
      .from(tasks)
      .where(and(taskWhere, eq(tasks.completed, false)))
      .orderBy(
        priorityRank,
        sql`${tasks.dueDate} ASC NULLS LAST`,
        asc(tasks.position),
        asc(tasks.id),
      )
      .limit(PRIORITY_TASKS_LIMIT),
  ]);

  const today = todayRows.map((r) => r.event);
  const ongoing = today.find((e) => !e.allDay && e.startAt <= now && e.endAt > now);
  const next = today.find((e) => !e.allDay && e.startAt > now);
  const remaining = today.filter((e) => e.allDay || e.endAt > now).length;

  const total = taskCounts.reduce((sum, r) => sum + r.value, 0);
  const completed = taskCounts.find((r) => r.completed)?.value ?? 0;
  const countStatus = (status: string) => memberStats.filter((s) => s.status === status).length;

  return {
    today: {
      date: week.today,
      events: await present(today, userId, membership),
      remaining,
      ongoingEventId: ongoing?.id ?? null,
      nextEventId: next?.id ?? null,
    },
    week: { start: week.start, end: week.end, days: week.days },
    me: memberStats.find((s) => s.memberId === userId) ?? null,
    tasks: {
      total,
      open: total - completed,
      completed,
      completion: total ? Math.round((completed / total) * 100) : 0,
      priority: priorityRows.map(toTask),
    },
    team: {
      total: memberStats.length,
      available: countStatus("available"),
      busy: countStatus("busy"),
      away: countStatus("away"),
    },
  };
};

export const categoryStatsService = async (
  userId: string,
  workspaceId: string,
  page: PaginationQuery,
) => {
  const ctx = await viewerContext(userId, workspaceId);
  const { now, timeZone, week, membership } = ctx;

  const categoryWhere = eq(categories.workspaceId, workspaceId);
  const active = and(eq(events.workspaceId, workspaceId), ne(events.status, "cancelled"));

  const [pageRows, totalCategories, weekRows] = await Promise.all([
    db
      .select({ id: categories.id })
      .from(categories)
      .where(categoryWhere)
      .orderBy(asc(categories.position), asc(categories.createdAt))
      .limit(page.limit)
      .offset(pageOffset(page)),
    db.$count(categories, categoryWhere),
    db
      .select()
      .from(events)
      .where(and(active, gte(events.startAt, week.start), lt(events.startAt, week.end))),
  ]);
  const categoryIds = pageRows.map((c) => c.id);
  const totalMinutes = weekRows.reduce((sum, e) => sum + minutesOf(e), 0);
  const base = {
    totalMinutes,
    week: { start: week.start, end: week.end, days: week.days },
  };
  if (categoryIds.length === 0) {
    return { categoryStats: [], ...base, pagination: pageMeta(page, totalCategories) };
  }

  const [upcomingRows, taskRows, nextRows, weekAttendees] = await Promise.all([
    db
      .select({ categoryId: events.categoryId, value: count() })
      .from(events)
      .where(and(active, inArray(events.categoryId, categoryIds), gt(events.endAt, now)))
      .groupBy(events.categoryId),
    db
      .select({ categoryId: tasks.categoryId, completed: tasks.completed, value: count() })
      .from(tasks)
      .where(and(eq(tasks.workspaceId, workspaceId), inArray(tasks.categoryId, categoryIds)))
      .groupBy(tasks.categoryId, tasks.completed),
    db
      .selectDistinctOn([events.categoryId])
      .from(events)
      .where(and(active, inArray(events.categoryId, categoryIds), gt(events.startAt, now)))
      .orderBy(events.categoryId, asc(events.startAt), asc(events.id)),
    weekRows.length > 0
      ? db
          .select({ eventId: eventAttendees.eventId, userId: eventAttendees.userId })
          .from(eventAttendees)
          .innerJoin(
            workspaceMembers,
            and(
              eq(workspaceMembers.workspaceId, workspaceId),
              eq(workspaceMembers.userId, eventAttendees.userId),
            ),
          )
          .where(inArray(eventAttendees.eventId, weekRows.map((e) => e.id)))
          .orderBy(asc(workspaceMembers.joinedAt))
      : Promise.resolve([]),
  ]);

  const nextEvents = await present(nextRows, userId, membership);

  const categoryStats = categoryIds.map((categoryId) => {
    const weekEvents = weekRows.filter((e) => e.categoryId === categoryId);
    const weekMinutes = weekEvents.reduce((sum, e) => sum + minutesOf(e), 0);
    const weekEventIds = new Set(weekEvents.map((e) => e.id));
    const categoryTasks = taskRows.filter((r) => r.categoryId === categoryId);
    const totalTasks = categoryTasks.reduce((sum, r) => sum + r.value, 0);
    const nextRow = nextRows.find((e) => e.categoryId === categoryId);

    return {
      categoryId,
      upcoming: upcomingRows.find((r) => r.categoryId === categoryId)?.value ?? 0,
      weekEvents: weekEvents.length,
      weekMinutes,
      share: totalMinutes ? Math.round((weekMinutes / totalMinutes) * 100) : 0,
      openTasks: categoryTasks.filter((r) => !r.completed).reduce((sum, r) => sum + r.value, 0),
      totalTasks,
      nextEvent: nextRow ? (nextEvents.find((e) => e.id === nextRow.id) ?? null) : null,
      dailyMinutes: week.days.map((day) =>
        weekEvents
          .filter((e) => zonedDate(e.startAt, timeZone) === day)
          .reduce((sum, e) => sum + minutesOf(e), 0),
      ),
      peopleIds: [
        ...new Set(weekAttendees.filter((a) => weekEventIds.has(a.eventId)).map((a) => a.userId)),
      ],
    };
  });

  return { categoryStats, ...base, pagination: pageMeta(page, totalCategories) };
};
