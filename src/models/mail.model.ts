import {
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { integrationProviderEnum, integrationStatusEnum } from "@/models/integration.model";
import { users } from "@/models/user.model";

export const mailAccounts = pgTable(
  "mail_accounts",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: integrationProviderEnum().notNull(),
    accountId: varchar("account_id", { length: 255 }).notNull(),
    accountEmail: varchar("account_email", { length: 255 }),
    refreshToken: text("refresh_token").notNull(),
    accessToken: text("access_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    scopes: text().notNull(),
    status: integrationStatusEnum().notNull().default("active"),
    lastError: varchar("last_error", { length: 500 }),
    inboxFolderId: varchar("inbox_folder_id", { length: 512 }),
    subscriptionId: varchar("subscription_id", { length: 255 }),
    subscriptionSecretHash: varchar("subscription_secret_hash", { length: 64 }),
    subscriptionExpiresAt: timestamp("subscription_expires_at", { withTimezone: true }),
    deltaLink: text("delta_link"),
    polledAt: timestamp("polled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex("mail_account_user_provider").on(t.userId, t.provider),
    uniqueIndex("mail_account_subscription").on(t.subscriptionId),
    index("mail_account_status_idx").on(t.status),
  ],
);

export type MailAccount = typeof mailAccounts.$inferSelect;
