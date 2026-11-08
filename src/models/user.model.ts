import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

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
      sql`${table.username} IS NOT NULL OR ${table.username} = lower(${table.username})`,
    ),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
