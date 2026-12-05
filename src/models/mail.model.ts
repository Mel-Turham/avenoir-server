import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { integrationStatusEnum } from "@/models/integration.model";
import { users } from "@/models/user.model";

export const mailProviderEnum = pgEnum("mail_provider", ["outlook", "gmail", "imap"]);

export const mailSecurityEnum = pgEnum("mail_security", ["tls", "starttls"]);

export const mailAccounts = pgTable(
  "mail_accounts",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: mailProviderEnum().notNull(),
    email: varchar("account_email", { length: 255 }).notNull(),
    displayName: varchar("display_name", { length: 120 }),
    accountId: varchar("account_id", { length: 255 }).notNull(),
    refreshToken: text("refresh_token"),
    accessToken: text("access_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    scopes: text(),
    imapHost: varchar("imap_host", { length: 255 }),
    imapPort: integer("imap_port"),
    imapSecurity: mailSecurityEnum("imap_security"),
    smtpHost: varchar("smtp_host", { length: 255 }),
    smtpPort: integer("smtp_port"),
    smtpSecurity: mailSecurityEnum("smtp_security"),
    username: varchar({ length: 255 }),
    password: text(),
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
    uniqueIndex("mail_account_user_email").on(t.userId, sql`lower(${t.email})`),
    uniqueIndex("mail_account_user_identity").on(t.userId, t.provider, t.accountId),
    uniqueIndex("mail_account_subscription").on(t.subscriptionId),
    index("mail_account_status_idx").on(t.status),
    check(
      "mail_account_credentials",
      sql`CASE WHEN ${t.provider} = 'imap'
        THEN ${t.password} IS NOT NULL AND ${t.username} IS NOT NULL
          AND ${t.imapHost} IS NOT NULL AND ${t.imapPort} IS NOT NULL AND ${t.imapSecurity} IS NOT NULL
          AND ${t.smtpHost} IS NOT NULL AND ${t.smtpPort} IS NOT NULL AND ${t.smtpSecurity} IS NOT NULL
        ELSE ${t.refreshToken} IS NOT NULL AND ${t.scopes} IS NOT NULL END`,
    ),
  ],
);

export type MailAccount = typeof mailAccounts.$inferSelect;
export type MailProviderName = (typeof mailProviderEnum.enumValues)[number];

export const mailTrustedSenders = pgTable(
  "mail_trusted_senders",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    email: varchar({ length: 320 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("mail_trusted_sender_unique").on(t.userId, t.email)],
);
