import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

// Valeurs alignées sur `ColorKey` et `MemberStatus` du frontend
export const userColorEnum = pgEnum("user_color", [
  "blue",
  "purple",
  "green",
  "yellow",
  "orange",
  "pink",
  "cyan",
  "gray",
]);

export const userStatusEnum = pgEnum("user_status", [
  "available",
  "busy",
  "away",
]);

export const users = pgTable(
  "users",
  {
    id: uuid().primaryKey().defaultRandom(),
    email: varchar({ length: 255 }).notNull().unique(),
    emailVerified: boolean("email_verified").notNull().default(false),
    name: varchar({ length: 255 }),
    username: varchar({ length: 255 }).unique(),
    userAvatar: text("user_avatar"),
    passwordHash: text("password_hash"),
    googleId: text("google_id").unique(),
    phone: varchar({ length: 32 }),
    location: varchar({ length: 120 }),
    color: userColorEnum().notNull().default("blue"),
    status: userStatusEnum().notNull().default("available"),
    workStartHour: smallint("work_start_hour").notNull().default(9),
    workEndHour: smallint("work_end_hour").notNull().default(18),
    timezone: varchar({ length: 64 }).notNull().default("Europe/Paris"),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check("user_email_lowercase", sql`${table.email} = lower(${table.email})`),
    check(
      "user_username_lowercase",
      sql`${table.username} IS NULL OR ${table.username} = lower(${table.username})`,
    ),
    check(
      "user_work_hours_range",
      sql`${table.workStartHour} >= 0 AND ${table.workEndHour} <= 24 AND ${table.workStartHour} < ${table.workEndHour}`,
    ),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
