import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { externalCalendars } from "@/models/integration.model";
import { categories } from "@/models/task.model";
import { users } from "@/models/user.model";
import { workspaces } from "@/models/workspace.model";

export const eventStatusEnum = pgEnum("event_status", [
  "confirmed",
  "tentative",
  "cancelled",
]);

export const eventSourceEnum = pgEnum("event_source", ["avenoir", "google", "outlook"]);

export const events = pgTable(
  "events",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    title: varchar({ length: 200 }).notNull(),
    description: text(),
    location: varchar({ length: 200 }),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    endAt: timestamp("end_at", { withTimezone: true }).notNull(),
    allDay: boolean("all_day").notNull().default(false),
    categoryId: varchar("category_id", { length: 64 }).notNull(),
    status: eventStatusEnum().notNull().default("confirmed"),
    source: eventSourceEnum().notNull().default("avenoir"),
    externalCalendarId: uuid("external_calendar_id").references(
      () => externalCalendars.id,
      {
        onDelete: "cascade",
      },
    ),
    externalId: varchar("external_id", { length: 1024 }),
    externalUrl: text("external_url"),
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
      name: "event_category_fk",
      columns: [t.workspaceId, t.categoryId],
      foreignColumns: [categories.workspaceId, categories.id],
    }),
    index("event_range_idx").on(t.workspaceId, t.startAt, t.endAt),
    uniqueIndex("event_external_unique")
      .on(t.externalCalendarId, t.externalId)
      .where(sql`${t.externalCalendarId} IS NOT NULL`),
    check(
      "event_external_source",
      sql`(${t.source} = 'avenoir') = (${t.externalCalendarId} IS NULL)`,
    ),
    check(
      "event_end_after_start",
      sql`(${t.allDay} AND ${t.endAt} >= ${t.startAt}) OR ${t.endAt} > ${t.startAt}`,
    ),
  ],
);

export const eventAttendees = pgTable(
  "event_attendees",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.userId] }),
    index("event_attendee_user_idx").on(t.userId),
  ],
);

export type CalendarEvent = typeof events.$inferSelect;
export type EventStatus = (typeof eventStatusEnum.enumValues)[number];
export type EventSource = (typeof eventSourceEnum.enumValues)[number];
