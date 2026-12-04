import {
  boolean,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { users } from "@/models/user.model";

export const integrationProviderEnum = pgEnum("integration_provider", ["google", "outlook"]);

export const oauthPurposeEnum = pgEnum("oauth_purpose", ["calendar", "mail"]);

export const integrationStatusEnum = pgEnum("integration_status", [
  "active",
  "error",
  "revoked",
]);

export const calendarIntegrations = pgTable(
  "calendar_integrations",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: integrationProviderEnum().notNull(),
    accountEmail: varchar("account_email", { length: 255 }),
    accountId: varchar("account_id", { length: 255 }).notNull(),
    refreshToken: text("refresh_token").notNull(),
    accessToken: text("access_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    scopes: text().notNull(),
    exportCalendarId: varchar("export_calendar_id", { length: 255 }),
    status: integrationStatusEnum().notNull().default("active"),
    lastError: varchar("last_error", { length: 500 }),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    syncStartedAt: timestamp("sync_started_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [uniqueIndex("calendar_integration_user_provider").on(t.userId, t.provider)],
);

export const externalCalendars = pgTable(
  "external_calendars",
  {
    id: uuid().primaryKey().defaultRandom(),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => calendarIntegrations.id, { onDelete: "cascade" }),
    externalId: varchar("external_id", { length: 255 }).notNull(),
    name: varchar({ length: 255 }).notNull(),
    color: varchar({ length: 16 }),
    primary: boolean().notNull().default(false),
    selected: boolean().notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("external_calendar_unique").on(t.integrationId, t.externalId)],
);

export const exportedEvents = pgTable(
  "exported_events",
  {
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => calendarIntegrations.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").notNull(),
    externalId: varchar("external_id", { length: 1024 }).notNull(),
    hash: varchar({ length: 64 }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("exported_event_unique").on(t.integrationId, t.eventId),
    index("exported_event_integration_idx").on(t.integrationId),
  ],
);

export const oauthStates = pgTable(
  "oauth_states",
  {
    stateHash: varchar("state_hash", { length: 64 }).primaryKey(),
    bindingHash: varchar("binding_hash", { length: 64 }).notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: integrationProviderEnum().notNull(),
    purpose: oauthPurposeEnum().notNull().default("calendar"),
    codeVerifier: text("code_verifier").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("oauth_state_expires_idx").on(t.expiresAt)],
);

export type CalendarIntegration = typeof calendarIntegrations.$inferSelect;
export type ExternalCalendar = typeof externalCalendars.$inferSelect;
