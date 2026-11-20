import { sql } from "drizzle-orm";
import {
  date,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import type { TaskPriority } from "@/models/task.model";
import { type userColorEnum, users } from "@/models/user.model";
import { workspaces } from "@/models/workspace.model";

export const notificationKindEnum = pgEnum("notification_kind", [
  "invitation",
  "member_joined",
  "task_reminder",
  "message",
  "task_assigned",
  "task_completed",
  "group_added",
]);

type UserColor = (typeof userColorEnum.enumValues)[number];

export type NotificationPayload =
  | {
      kind: "invitation";
      invitationId: string;
      workspaceName: string;
      workspaceColor: UserColor;
      role: "admin" | "member";
      status: "pending" | "accepted" | "declined";
    }
  | { kind: "member_joined"; role: "owner" | "admin" | "member" }
  | {
      kind: "task_reminder";
      taskId: string;
      taskTitle: string;
      dueAt: string;
      personal: boolean;
    }
  | {
      kind: "message";
      conversationId: string;
      conversationName?: string;
      preview: string;
      count: number;
    }
  | {
      kind: "task_assigned";
      taskId: string;
      taskTitle: string;
      priority: TaskPriority;
      dueAt?: string;
    }
  | { kind: "task_completed"; taskId: string; taskTitle: string }
  | { kind: "group_added"; conversationId: string; conversationName: string };

export type NotificationKind = NotificationPayload["kind"];

export const notifications = pgTable(
  "notifications",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    kind: notificationKindEnum().notNull(),
    payload: jsonb().$type<NotificationPayload>().notNull(),
    dedupeKey: varchar("dedupe_key", { length: 200 }),
    readAt: timestamp("read_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("notification_user_created_idx").on(t.userId, t.createdAt),
    index("notification_user_unread_idx")
      .on(t.userId)
      .where(sql`${t.readAt} IS NULL AND ${t.archivedAt} IS NULL`),
    uniqueIndex("notification_user_dedupe")
      .on(t.userId, t.dedupeKey)
      .where(sql`${t.dedupeKey} IS NOT NULL`),
  ],
);

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text().notNull().unique(),
    p256dh: varchar({ length: 255 }).notNull(),
    auth: varchar({ length: 255 }).notNull(),
    userAgent: varchar("user_agent", { length: 255 }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("push_subscription_user_idx").on(t.userId)],
);

export const notificationDigests = pgTable("notification_digests", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  lastSentOn: date("last_sent_on", { mode: "string" }).notNull(),
});

export type Notification = typeof notifications.$inferSelect;
export type NewNotification = typeof notifications.$inferInsert;
export type PushSubscription = typeof pushSubscriptions.$inferSelect;
