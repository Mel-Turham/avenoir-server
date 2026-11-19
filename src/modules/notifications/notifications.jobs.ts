import { and, asc, eq, lt, ne, sql } from "drizzle-orm";
import { db } from "@/config/db";
import { appUrl, env } from "@/config/env";
import { logger } from "@/lib/logger";
import { resend } from "@/lib/resend";
import { shiftDate, zonedMidnight } from "@/lib/zoned-date";
import {
  eventAttendees,
  events,
  notificationDigests,
  notifications,
  tasks,
  userSettings,
  users,
  workspaceMembers,
  workspaces,
} from "@/models";
import { escapeHTML } from "@/modules/auth/emails/render";
import { notify } from "@/modules/notifications/notifications.service";

const DEFAULT_REMINDER_MINUTES = 10;
const REMINDER_GRACE_MINUTES = 60;
const DIGEST_WINDOW_HOURS = 3;
const DIGEST_BATCH = 50;

const validTimezone = sql`${users.timezone} IN (SELECT name FROM pg_timezone_names)`;

export const runTaskReminders = async () => {
  const recipient = sql`coalesce(${tasks.assigneeId}, ${tasks.createdById})`;
  const reminderMinutes = sql`coalesce(${userSettings.reminderMinutes}, ${DEFAULT_REMINDER_MINUTES})`;
  const dueAt = sql<Date>`((${tasks.dueDate} + coalesce(${tasks.dueTime}::time, make_time(${users.workStartHour}::int, 0, 0))) AT TIME ZONE ${users.timezone})`;

  const due = await db
    .select({
      taskId: tasks.id,
      title: tasks.title,
      workspaceId: tasks.workspaceId,
      kind: workspaces.kind,
      userId: users.id,
      dueAt: dueAt.mapWith((value: string | Date) => new Date(value)),
    })
    .from(tasks)
    .innerJoin(workspaces, eq(workspaces.id, tasks.workspaceId))
    .innerJoin(users, sql`${users.id} = ${recipient}`)
    .innerJoin(
      workspaceMembers,
      and(eq(workspaceMembers.workspaceId, tasks.workspaceId), eq(workspaceMembers.userId, users.id)),
    )
    .leftJoin(userSettings, eq(userSettings.userId, users.id))
    .where(
      and(
        eq(tasks.completed, false),
        sql`${tasks.dueDate} BETWEEN current_date - 1 AND current_date + 8`,
        sql`${reminderMinutes} > 0`,
        validTimezone,
        sql`${dueAt} - make_interval(mins => ${reminderMinutes}::int) <= now()`,
        sql`${dueAt} > now() - make_interval(mins => ${REMINDER_GRACE_MINUTES})`,
      ),
    )
    .limit(500);

  if (due.length === 0) return 0;
  const created = await notify(
    due.map((row) => ({
      userId: row.userId,
      workspaceId: row.workspaceId,
      dedupeKey: `task_reminder:${row.taskId}:${row.dueAt.toISOString()}`,
      payload: {
        kind: "task_reminder" as const,
        taskId: row.taskId,
        taskTitle: row.title,
        dueAt: row.dueAt.toISOString(),
        personal: row.kind === "personal",
      },
    })),
  );
  return created.length;
};

const claimDigests = async () => {
  const localToday = sql`(now() AT TIME ZONE ${users.timezone})::date`;
  const localHour = sql`extract(hour from now() AT TIME ZONE ${users.timezone})`;
  const candidates = db
    .select({ userId: users.id, lastSentOn: sql`${localToday}`.as("last_sent_on") })
    .from(users)
    .leftJoin(userSettings, eq(userSettings.userId, users.id))
    .leftJoin(notificationDigests, eq(notificationDigests.userId, users.id))
    .where(
      and(
        eq(users.emailVerified, true),
        sql`coalesce(${userSettings.notifyEmail}, true)`,
        validTimezone,
        sql`${localHour} >= ${env.DIGEST_HOUR} AND ${localHour} < ${env.DIGEST_HOUR + DIGEST_WINDOW_HOURS}`,
        sql`(${notificationDigests.lastSentOn} IS NULL OR ${notificationDigests.lastSentOn} < ${localToday})`,
      ),
    )
    .limit(DIGEST_BATCH);

  return db
    .insert(notificationDigests)
    .select(candidates)
    .onConflictDoUpdate({
      target: notificationDigests.userId,
      set: { lastSentOn: sql`excluded.last_sent_on` },
      setWhere: sql`${notificationDigests.lastSentOn} < excluded.last_sent_on`,
    })
    .returning();
};

const timeFormatter = (timeZone: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone, hour: "2-digit", minute: "2-digit" });

const dayFormatter = (timeZone: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone, weekday: "long", day: "numeric", month: "long" });

export const buildDigest = async (userId: string, today: string) => {
  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { email: true, name: true, timezone: true },
  });
  if (!user) return null;
  const start = zonedMidnight(today, user.timezone);
  const end = zonedMidnight(shiftDate(today, 1), user.timezone);

  const [todayEvents, todayTasks] = await Promise.all([
    db
      .select({
        title: events.title,
        startAt: events.startAt,
        endAt: events.endAt,
        allDay: events.allDay,
        location: events.location,
        workspace: workspaces.name,
      })
      .from(eventAttendees)
      .innerJoin(events, eq(events.id, eventAttendees.eventId))
      .innerJoin(workspaces, eq(workspaces.id, events.workspaceId))
      .innerJoin(
        workspaceMembers,
        and(eq(workspaceMembers.workspaceId, events.workspaceId), eq(workspaceMembers.userId, userId)),
      )
      .where(
        and(
          eq(eventAttendees.userId, userId),
          ne(events.status, "cancelled"),
          lt(events.startAt, end),
          sql`CASE WHEN ${events.allDay} THEN ${events.endAt} + interval '1 day' ELSE ${events.endAt} END > ${start.toISOString()}::timestamptz`,
        ),
      )
      .orderBy(asc(events.allDay), asc(events.startAt))
      .limit(30),
    db
      .select({
        title: tasks.title,
        dueTime: tasks.dueTime,
        priority: tasks.priority,
        workspace: workspaces.name,
      })
      .from(tasks)
      .innerJoin(workspaces, eq(workspaces.id, tasks.workspaceId))
      .innerJoin(
        workspaceMembers,
        and(eq(workspaceMembers.workspaceId, tasks.workspaceId), eq(workspaceMembers.userId, userId)),
      )
      .where(
        and(
          eq(tasks.assigneeId, userId),
          eq(tasks.completed, false),
          eq(tasks.dueDate, today),
        ),
      )
      .orderBy(sql`${tasks.dueTime} NULLS LAST`, asc(tasks.title))
      .limit(30),
  ]);

  if (todayEvents.length === 0 && todayTasks.length === 0) return null;
  return { user, today, start, events: todayEvents, tasks: todayTasks };
};

type Digest = NonNullable<Awaited<ReturnType<typeof buildDigest>>>;

const row = (time: string, title: string, meta: string) =>
  `<tr><td style="padding:8px 12px 8px 0;color:#6b7280;font-size:13px;white-space:nowrap;vertical-align:top">${time}</td><td style="padding:8px 0;font-size:14px;color:#111827"><strong>${title}</strong><br><span style="color:#6b7280;font-size:12px">${meta}</span></td></tr>`;

export const renderDigest = ({ user, start, events: list, tasks: todo }: Digest) => {
  const time = timeFormatter(user.timezone);
  const day = dayFormatter(user.timezone).format(start);
  const greeting = escapeHTML(user.name?.split(" ")[0] ?? "");
  const eventRows = list
    .map((e) =>
      row(
        e.allDay ? "Journée" : `${time.format(e.startAt)} – ${time.format(e.endAt)}`,
        escapeHTML(e.title),
        escapeHTML([e.workspace, e.location].filter(Boolean).join(" · ")),
      ),
    )
    .join("");
  const taskRows = todo
    .map((t) => row(t.dueTime ?? "Aujourd’hui", escapeHTML(t.title), escapeHTML(t.workspace)))
    .join("");
  const section = (title: string, rows: string) =>
    rows
      ? `<h2 style="font-size:15px;margin:24px 0 4px;color:#111827">${title}</h2><table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse">${rows}</table>`
      : "";

  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif"><div style="max-width:560px;margin:0 auto;padding:32px 16px"><div style="background:#fff;border-radius:16px;padding:28px">
<p style="margin:0;color:#6b7280;font-size:13px;text-transform:capitalize">${escapeHTML(day)}</p>
<h1 style="margin:4px 0 0;font-size:20px;color:#111827">Bonjour${greeting ? ` ${greeting}` : ""}, voici votre journée</h1>
${section(`Agenda (${list.length})`, eventRows)}
${section(`Tâches à rendre (${todo.length})`, taskRows)}
<p style="margin:28px 0 0"><a href="${appUrl}/dashboard" style="display:inline-block;background:#007aff;color:#fff;text-decoration:none;padding:10px 18px;border-radius:10px;font-size:14px">Ouvrir Avenoir</a></p>
</div><p style="color:#9ca3af;font-size:12px;text-align:center;margin:16px 0 0">Vous recevez ce résumé car il est activé dans vos paramètres de notifications. <a href="${appUrl}/settings/notifications" style="color:#9ca3af">Le désactiver</a></p></div></body></html>`;

  const text = [
    `Votre journée — ${day}`,
    ...(list.length ? ["", "Agenda :", ...list.map((e) => `- ${e.allDay ? "Journée" : time.format(e.startAt)} ${e.title}`)] : []),
    ...(todo.length ? ["", "Tâches :", ...todo.map((t) => `- ${t.dueTime ?? ""} ${t.title}`.replace("-  ", "- "))] : []),
    "",
    `${appUrl}/dashboard`,
  ].join("\n");

  return { html, text, subject: `Votre journée : ${list.length} événement${list.length > 1 ? "s" : ""}, ${todo.length} tâche${todo.length > 1 ? "s" : ""}` };
};

export const runDailyDigests = async () => {
  const claimed = await claimDigests();
  let sent = 0;
  for (const { userId, lastSentOn } of claimed) {
    try {
      const digest = await buildDigest(userId, lastSentOn);
      if (!digest) continue;
      const { html, text, subject } = renderDigest(digest);
      const { error } = await resend.emails.send({
        from: env.EMAIL_FROM,
        to: digest.user.email,
        subject,
        html,
        text,
      });
      if (error) throw new Error(error.message);
      sent += 1;
    } catch (err) {
      logger.error({ err, userId }, "Envoi du résumé quotidien échoué");
    }
  }
  return sent;
};

export const purgeOldNotifications = async () => {
  await db
    .delete(notifications)
    .where(
      and(
        lt(notifications.createdAt, sql`now() - interval '90 days'`),
        sql`${notifications.readAt} IS NOT NULL OR ${notifications.archivedAt} IS NOT NULL`,
      ),
    );
};

