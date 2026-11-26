import { and, asc, desc, eq, exists, inArray, isNotNull, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/config/db";
import { HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import { rolesWith } from "@/lib/permissions";
import { emitToUser } from "@/lib/realtime";
import { isAllowedPushEndpoint, sendPush, vapidPublicKey, webPushEnabled } from "@/lib/web-push";
import { zonedMidnight } from "@/lib/zoned-date";
import {
  type Notification,
  type NotificationPayload,
  notifications,
  pushSubscriptions,
  type Task,
  userSettings,
  users,
  type Workspace,
  type WorkspaceInvitation,
  type WorkspaceRole,
  workspaceMembers,
  workspaces,
} from "@/models";
import {
  notificationTag,
  notificationText,
  notificationUrl,
  toNotification,
} from "@/modules/notifications/notifications.mapper";
import {
  MAX_PUSH_SUBSCRIPTIONS,
  type NotificationListQuery,
  type PushSubscriptionInput,
  type ReadAllInput,
  type UpdateNotificationInput,
} from "@/modules/notifications/notifications.schema";

const NOTIFICATION_NOT_FOUND = "Notification introuvable";

export type NotificationDraft = {
  userId: string;
  workspaceId: string;
  actorId?: string | null;
  payload: NotificationPayload;
  dedupeKey?: string;
};

const visible = (userId: string) =>
  or(
    eq(notifications.kind, "invitation"),
    exists(
      db
        .select({ one: sql`1` })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, notifications.workspaceId),
            eq(workspaceMembers.userId, userId),
          ),
        ),
    ),
  );

const clearMessageKey = sql`CASE WHEN ${notifications.kind} = 'message' THEN NULL ELSE ${notifications.dedupeKey} END`;

const pushEnabledUsers = async (userIds: string[]) => {
  if (!webPushEnabled || userIds.length === 0) return new Set<string>();
  const rows = await db
    .select({ userId: userSettings.userId })
    .from(userSettings)
    .where(and(inArray(userSettings.userId, userIds), eq(userSettings.notifyPush, true)));
  return new Set(rows.map((r) => r.userId));
};

const sendPushes = async (rows: Notification[]) => {
  const enabled = await pushEnabledUsers([...new Set(rows.map((r) => r.userId))]);
  const targets = rows.filter((r) => enabled.has(r.userId));
  if (targets.length === 0) return;

  const actorIds = [...new Set(targets.flatMap((r) => (r.actorId ? [r.actorId] : [])))];
  const workspaceIds = [...new Set(targets.map((r) => r.workspaceId))];
  const [subscriptions, actors, spaces] = await Promise.all([
    db
      .select()
      .from(pushSubscriptions)
      .where(inArray(pushSubscriptions.userId, [...enabled])),
    actorIds.length > 0
      ? db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, actorIds))
      : Promise.resolve([]),
    db.select({ id: workspaces.id, name: workspaces.name }).from(workspaces).where(inArray(workspaces.id, workspaceIds)),
  ]);
  const actorName = new Map(actors.map((a) => [a.id, a.name ?? a.email.split("@")[0] ?? null]));
  const workspaceName = new Map(spaces.map((w) => [w.id, w.name]));

  const gone: string[] = [];
  const sent: string[] = [];
  await Promise.all(
    targets.flatMap((row) => {
      const text = notificationText(
        row.payload,
        row.actorId ? (actorName.get(row.actorId) ?? null) : null,
        workspaceName.get(row.workspaceId) ?? null,
      );
      return subscriptions
        .filter((s) => s.userId === row.userId)
        .map(async (subscription) => {
          const result = await sendPush(subscription, {
            ...text,
            url: notificationUrl(row),
            tag: notificationTag(row),
            notificationId: row.id,
            kind: row.kind,
          });
          if (result === "gone") gone.push(subscription.id);
          if (result === "sent") sent.push(subscription.id);
        });
    }),
  );
  if (gone.length > 0) {
    await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, [...new Set(gone)]));
  }
  if (sent.length > 0) {
    await db
      .update(pushSubscriptions)
      .set({ lastUsedAt: new Date() })
      .where(inArray(pushSubscriptions.id, [...new Set(sent)]));
  }
};

const deliver = (rows: Notification[], event: "notification:new" | "notification:updated") => {
  for (const row of rows) emitToUser(row.userId, event, toNotification(row));
  sendPushes(rows).catch((err) => logger.error({ err }, "Envoi des notifications push échoué"));
};

export const notify = async (drafts: NotificationDraft[]) => {
  const values = drafts
    .filter((d) => d.userId !== d.actorId)
    .map((d) => ({
      userId: d.userId,
      workspaceId: d.workspaceId,
      actorId: d.actorId ?? null,
      kind: d.payload.kind,
      payload: d.payload,
      dedupeKey: d.dedupeKey ?? null,
    }));
  if (values.length === 0) return [];
  const rows = await db.insert(notifications).values(values).onConflictDoNothing().returning();
  deliver(rows, "notification:new");
  return rows;
};

export const notifySafely = (task: () => Promise<unknown>) => {
  task().catch((err) => logger.error({ err }, "Création de notification échouée"));
};

export const listNotificationsService = async (
  userId: string,
  { filter, workspaceId, before, limit }: NotificationListQuery,
) => {
  const scope = and(
    eq(notifications.userId, userId),
    workspaceId ? eq(notifications.workspaceId, workspaceId) : undefined,
    visible(userId),
  );
  const cursor = before
    ? await db.query.notifications.findFirst({
        where: and(eq(notifications.userId, userId), eq(notifications.id, before)),
        columns: { id: true, createdAt: true },
      })
    : null;
  if (before && !cursor) throw new HttpError(422, "Curseur invalide.");

  const byFilter = {
    all: isNull(notifications.archivedAt),
    unread: and(isNull(notifications.archivedAt), isNull(notifications.readAt)),
    archived: isNotNull(notifications.archivedAt),
  };

  const [rows, [counts]] = await Promise.all([
    db
      .select()
      .from(notifications)
      .where(
        and(
          scope,
          byFilter[filter],
          cursor
            ? or(
                lt(notifications.createdAt, cursor.createdAt),
                and(eq(notifications.createdAt, cursor.createdAt), lt(notifications.id, cursor.id)),
              )
            : undefined,
        ),
      )
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(limit + 1),
    db
      .select({
        all: sql<number>`count(*) filter (where ${notifications.archivedAt} is null)`.mapWith(Number),
        unread: sql<number>`count(*) filter (where ${notifications.archivedAt} is null and ${notifications.readAt} is null)`.mapWith(Number),
        archived: sql<number>`count(*) filter (where ${notifications.archivedAt} is not null)`.mapWith(Number),
      })
      .from(notifications)
      .where(scope),
  ]);

  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  return {
    notifications: page.map(toNotification),
    counts: counts ?? { all: 0, unread: 0, archived: 0 },
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
};

export const updateNotificationService = async (
  userId: string,
  notificationId: string,
  { read, archived }: UpdateNotificationInput,
) => {
  const now = new Date();
  const [row] = await db
    .update(notifications)
    .set({
      ...(read !== undefined && {
        readAt: read ? sql`coalesce(${notifications.readAt}, ${now.toISOString()}::timestamptz)` : null,
      }),
      ...(archived !== undefined && {
        archivedAt: archived ? sql`coalesce(${notifications.archivedAt}, ${now.toISOString()}::timestamptz)` : null,
      }),
      ...((read || archived) && { dedupeKey: clearMessageKey }),
    })
    .where(and(eq(notifications.id, notificationId), eq(notifications.userId, userId)))
    .returning();
  if (!row) throw new HttpError(404, NOTIFICATION_NOT_FOUND);
  const view = toNotification(row);
  emitToUser(userId, "notification:updated", view);
  return view;
};

export const markAllReadService = async (userId: string, { workspaceId }: ReadAllInput) => {
  const readAt = new Date();
  const rows = await db
    .update(notifications)
    .set({ readAt, dedupeKey: clearMessageKey })
    .where(
      and(
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
        isNull(notifications.archivedAt),
        workspaceId ? eq(notifications.workspaceId, workspaceId) : undefined,
      ),
    )
    .returning({ id: notifications.id });
  const payload = { ids: rows.map((r) => r.id), readAt };
  emitToUser(userId, "notification:read-all", payload);
  return { updated: rows.length, readAt };
};

const previewOf = (body: string, attachmentKinds: string[]) => {
  const text = body.trim();
  if (text) return text.slice(0, 280);
  if (attachmentKinds.includes("audio")) return "Note vocale";
  const images = attachmentKinds.filter((k) => k === "image").length;
  if (images > 0) return images > 1 ? `${images} photos` : "Photo";
  if (attachmentKinds.includes("file")) return "Fichier";
  return "Nouveau message";
};

export const notifyNewMessage = async (input: {
  workspaceId: string;
  conversationId: string;
  conversationName: string | null;
  authorId: string;
  recipientIds: string[];
  body: string;
  attachmentKinds: string[];
}) => {
  const recipients = input.recipientIds.filter((id) => id !== input.authorId);
  if (recipients.length === 0) return;
  const now = new Date();
  const payload: NotificationPayload = {
    kind: "message",
    conversationId: input.conversationId,
    ...(input.conversationName ? { conversationName: input.conversationName } : {}),
    preview: previewOf(input.body, input.attachmentKinds),
    count: 1,
  };
  const rows = await db
    .insert(notifications)
    .values(
      recipients.map((userId) => ({
        userId,
        workspaceId: input.workspaceId,
        actorId: input.authorId,
        kind: "message" as const,
        payload,
        dedupeKey: `message:${input.conversationId}`,
        createdAt: now,
      })),
    )
    .onConflictDoUpdate({
      target: [notifications.userId, notifications.dedupeKey],
      targetWhere: sql`${notifications.dedupeKey} IS NOT NULL`,
      set: {
        actorId: sql`excluded.actor_id`,
        createdAt: sql`excluded.created_at`,
        payload: sql`jsonb_set(jsonb_set(${notifications.payload}, '{count}', to_jsonb(coalesce((${notifications.payload}->>'count')::int, 0) + 1)), '{preview}', excluded.payload->'preview')`,
      },
    })
    .returning();

  const fresh = rows.filter((r) => r.payload.kind === "message" && r.payload.count === 1);
  const grouped = rows.filter((r) => !fresh.includes(r));
  if (fresh.length > 0) deliver(fresh, "notification:new");
  if (grouped.length > 0) deliver(grouped, "notification:updated");
};

export const markConversationNotificationsRead = async (userId: string, conversationId: string) => {
  const rows = await db
    .update(notifications)
    .set({ readAt: new Date(), dedupeKey: null })
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.kind, "message"),
        isNull(notifications.readAt),
        sql`${notifications.payload}->>'conversationId' = ${conversationId}`,
      ),
    )
    .returning();
  for (const row of rows) emitToUser(userId, "notification:updated", toNotification(row));
};

export const notifyInvitations = async (
  invitations: WorkspaceInvitation[],
  workspace: Pick<Workspace, "id" | "name" | "color">,
  inviterId: string,
) => {
  if (invitations.length === 0) return;
  const invitees = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(inArray(users.email, invitations.map((i) => i.email)));
  const byEmail = new Map(invitees.map((u) => [u.email, u.id]));
  await notify(
    invitations.flatMap((invitation) => {
      const userId = byEmail.get(invitation.email);
      if (!userId || invitation.role === "owner") return [];
      return [
        {
          userId,
          workspaceId: workspace.id,
          actorId: inviterId,
          dedupeKey: `invitation:${invitation.id}`,
          payload: {
            kind: "invitation" as const,
            invitationId: invitation.id,
            workspaceName: workspace.name,
            workspaceColor: workspace.color,
            role: invitation.role,
            status: "pending" as const,
          },
        },
      ];
    }),
  );
};

const invitationMatch = (invitationId: string) =>
  and(
    eq(notifications.kind, "invitation"),
    sql`${notifications.payload}->>'invitationId' = ${invitationId}`,
  );

export const updateInvitationNotifications = async (
  invitationId: string,
  status: "accepted" | "declined",
) => {
  const rows = await db
    .update(notifications)
    .set({
      payload: sql`jsonb_set(${notifications.payload}, '{status}', to_jsonb(${status}::text))`,
      readAt: sql`coalesce(${notifications.readAt}, now())`,
    })
    .where(invitationMatch(invitationId))
    .returning();
  for (const row of rows) emitToUser(row.userId, "notification:updated", toNotification(row));
};

export const removeInvitationNotifications = async (invitationId: string) => {
  const rows = await db
    .delete(notifications)
    .where(invitationMatch(invitationId))
    .returning({ id: notifications.id, userId: notifications.userId });
  for (const row of rows) emitToUser(row.userId, "notification:deleted", { id: row.id });
};

export const notifyGroupAdded = async (input: {
  workspaceId: string;
  conversationId: string;
  conversationName: string;
  actorId: string;
  userIds: string[];
}) => {
  await notify(
    input.userIds.map((userId) => ({
      userId,
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      dedupeKey: `group_added:${input.conversationId}:${userId}`,
      payload: {
        kind: "group_added" as const,
        conversationId: input.conversationId,
        conversationName: input.conversationName,
      },
    })),
  );
};

export const notifyMemberJoined = async (workspaceId: string, memberId: string, role: WorkspaceRole) => {
  const managers = await db
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        inArray(workspaceMembers.role, rolesWith("members:manage")),
        ne(workspaceMembers.userId, memberId),
      ),
    );
  await notify(
    managers.map((m) => ({
      userId: m.userId,
      workspaceId,
      actorId: memberId,
      dedupeKey: `member_joined:${workspaceId}:${memberId}`,
      payload: { kind: "member_joined" as const, role },
    })),
  );
};

export const dueInstant = (dueDate: string, dueTime: string | null, timeZone: string, fallbackHour: number) => {
  const midnight = zonedMidnight(dueDate, timeZone);
  const [hours, minutes] = dueTime ? dueTime.split(":").map(Number) : [fallbackHour, 0];
  return new Date(midnight.getTime() + ((hours ?? 0) * 60 + (minutes ?? 0)) * 60_000);
};

const userClock = async (userId: string) => {
  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { timezone: true, workStartHour: true },
  });
  return { timeZone: user?.timezone ?? "Europe/Paris", workStartHour: user?.workStartHour ?? 9 };
};

const safeDueAt = async (task: Pick<Task, "dueDate" | "dueTime">, userId: string) => {
  if (!task.dueDate) return undefined;
  const clock = await userClock(userId);
  try {
    return dueInstant(task.dueDate, task.dueTime, clock.timeZone, clock.workStartHour).toISOString();
  } catch {
    return undefined;
  }
};

export const notifyTaskAssigned = async (task: Task, actorId: string) => {
  if (!task.assigneeId || task.assigneeId === actorId) return;
  const dueAt = await safeDueAt(task, task.assigneeId);
  await notify([
    {
      userId: task.assigneeId,
      workspaceId: task.workspaceId,
      actorId,
      payload: {
        kind: "task_assigned",
        taskId: task.id,
        taskTitle: task.title,
        priority: task.priority,
        ...(dueAt ? { dueAt } : {}),
      },
    },
  ]);
};

export const notifyTaskCompleted = async (task: Task, actorId: string) => {
  const candidates = [task.createdById, task.assigneeId].filter(
    (id): id is string => Boolean(id) && id !== actorId,
  );
  if (candidates.length === 0) return;
  const members = await db
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, task.workspaceId),
        inArray(workspaceMembers.userId, [...new Set(candidates)]),
      ),
    );
  await notify(
    members.map((m) => ({
      userId: m.userId,
      workspaceId: task.workspaceId,
      actorId,
      payload: { kind: "task_completed" as const, taskId: task.id, taskTitle: task.title },
    })),
  );
};

export const pushConfigService = () => ({
  enabled: webPushEnabled,
  publicKey: vapidPublicKey,
});

export const subscribePushService = async (
  userId: string,
  input: PushSubscriptionInput,
  userAgent: string | undefined,
) => {
  if (!webPushEnabled) {
    throw new HttpError(503, "Les notifications push ne sont pas configurées sur le serveur.");
  }
  if (!isAllowedPushEndpoint(input.endpoint)) {
    throw new HttpError(422, "Service de notification non reconnu.", [
      { source: "body", field: "endpoint", message: "Service de notification non reconnu." },
    ]);
  }

  const [subscription] = await db
    .insert(pushSubscriptions)
    .values({
      userId,
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      userAgent: userAgent?.slice(0, 255) ?? null,
      expiresAt: input.expirationTime ? new Date(input.expirationTime) : null,
    })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: {
        userId,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        userAgent: userAgent?.slice(0, 255) ?? null,
        expiresAt: input.expirationTime ? new Date(input.expirationTime) : null,
      },
    })
    .returning({ id: pushSubscriptions.id, createdAt: pushSubscriptions.createdAt });
  if (!subscription) throw new HttpError(500, "Impossible d'enregistrer l'abonnement");

  const keep = await db
    .select({ id: pushSubscriptions.id })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId))
    .orderBy(desc(pushSubscriptions.createdAt), asc(pushSubscriptions.id))
    .limit(MAX_PUSH_SUBSCRIPTIONS);
  await db.delete(pushSubscriptions).where(
    and(
      eq(pushSubscriptions.userId, userId),
      notInArray(
        pushSubscriptions.id,
        keep.map((k) => k.id),
      ),
    ),
  );

  const [settings] = await db
    .select({ notifyPush: userSettings.notifyPush })
    .from(userSettings)
    .where(eq(userSettings.userId, userId));
  return { subscription: { id: subscription.id, createdAt: subscription.createdAt }, notifyPush: settings?.notifyPush ?? false };
};

export const unsubscribePushService = async (userId: string, endpoint: string) => {
  await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
};
