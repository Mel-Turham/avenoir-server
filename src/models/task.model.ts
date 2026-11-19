import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { userColorEnum, users } from "@/models/user.model";
import { workspaces } from "@/models/workspace.model";

export const taskPriorityEnum = pgEnum("task_priority", [
  "low",
  "medium",
  "high",
]);

export const taskColumnIconEnum = pgEnum("task_column_icon", [
  "todo",
  "in_progress",
  "done",
  "bookmark",
  "flag",
  "idea",
  "rocket",
  "checklist",
  "bug",
  "star",
  "flash",
  "target",
]);

export const taskColumns = pgTable(
  "task_columns",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: varchar({ length: 64 }).notNull(),
    label: varchar({ length: 60 }).notNull(),
    color: userColorEnum().notNull().default("blue"),
    icon: taskColumnIconEnum().notNull().default("bookmark"),
    position: doublePrecision().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    index("task_column_position_idx").on(t.workspaceId, t.position),
  ],
);

export const categories = pgTable(
  "categories",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: varchar({ length: 64 }).notNull(),
    name: varchar({ length: 60 }).notNull(),
    color: userColorEnum().notNull().default("blue"),
    description: varchar({ length: 300 }),
    position: doublePrecision().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    index("category_position_idx").on(t.workspaceId, t.position),
  ],
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    title: varchar({ length: 200 }).notNull(),
    description: text(),
    status: varchar({ length: 64 }).notNull(),
    priority: taskPriorityEnum().notNull().default("medium"),
    completed: boolean().notNull().default(false),
    dueDate: date("due_date", { mode: "string" }),
    dueTime: varchar("due_time", { length: 5 }),
    categoryId: varchar("category_id", { length: 64 }).notNull(),
    assigneeId: uuid("assignee_id").references(() => users.id, {
      onDelete: "set null",
    }),
    position: doublePrecision().notNull(),
    createdById: uuid("created_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    foreignKey({
      name: "task_column_fk",
      columns: [t.workspaceId, t.status],
      foreignColumns: [taskColumns.workspaceId, taskColumns.id],
    }),
    foreignKey({
      name: "task_category_fk",
      columns: [t.workspaceId, t.categoryId],
      foreignColumns: [categories.workspaceId, categories.id],
    }),
    index("task_board_idx").on(t.workspaceId, t.status, t.position),
    index("task_assignee_idx").on(t.assigneeId),
    check(
      "task_due_time_format",
      sql`${t.dueTime} IS NULL OR ${t.dueTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
    check(
      "task_due_time_needs_date",
      sql`${t.dueTime} IS NULL OR ${t.dueDate} IS NOT NULL`,
    ),
  ],
);

export type TaskColumn = typeof taskColumns.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type TaskPriority = (typeof taskPriorityEnum.enumValues)[number];
