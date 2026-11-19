import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  pgEnum,
  pgTable,
  smallint,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "@/models/user.model";

export const accentColorEnum = pgEnum("accent_color", [
  "blue",
  "purple",
  "pink",
  "orange",
  "green",
  "cyan",
]);

export const calendarViewEnum = pgEnum("calendar_view", [
  "day",
  "week",
  "month",
]);

export const timeFormatEnum = pgEnum("time_format", ["24h", "12h"]);

export const userSettings = pgTable(
  "user_settings",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    accentColor: accentColorEnum("accent_color").notNull().default("blue"),
    weekStartsOn: smallint("week_starts_on").notNull().default(1),
    weekendDays: smallint("weekend_days")
      .array()
      .notNull()
      .default(sql`'{0,6}'::smallint[]`),
    defaultView: calendarViewEnum("default_view").notNull().default("week"),
    dayStartHour: smallint("day_start_hour").notNull().default(7),
    defaultEventMinutes: smallint("default_event_minutes")
      .notNull()
      .default(60),
    timeFormat: timeFormatEnum("time_format").notNull().default("24h"),
    showWeekends: boolean("show_weekends").notNull().default(true),
    notifyEmail: boolean("notify_email").notNull().default(true),
    notifyPush: boolean("notify_push").notNull().default(false),
    reminderMinutes: smallint("reminder_minutes").notNull().default(10),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check("settings_week_starts_on", sql`${t.weekStartsOn} IN (0, 1)`),
    check("settings_day_start_hour", sql`${t.dayStartHour} BETWEEN 0 AND 23`),
    check(
      "settings_default_event_minutes",
      sql`${t.defaultEventMinutes} BETWEEN 5 AND 1440`,
    ),
    check(
      "settings_reminder_minutes",
      sql`${t.reminderMinutes} BETWEEN 0 AND 10080`,
    ),
  ],
);

export type UserSettings = typeof userSettings.$inferSelect;
