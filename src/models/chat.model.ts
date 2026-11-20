import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { userColorEnum, users } from "@/models/user.model";
import { workspaces } from "@/models/workspace.model";

export const conversationKindEnum = pgEnum("conversation_kind", [
  "direct",
  "group",
]);

export const attachmentKindEnum = pgEnum("attachment_kind", [
  "image",
  "file",
  "audio",
  "link",
]);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    kind: conversationKindEnum().notNull(),
    name: varchar({ length: 80 }),
    description: varchar({ length: 500 }),
    color: userColorEnum(),
    image: text(),
    directKey: varchar("direct_key", { length: 80 }),
    createdById: uuid("created_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index("conversation_workspace_idx").on(t.workspaceId),
    uniqueIndex("conversation_direct_key")
      .on(t.workspaceId, t.directKey)
      .where(sql`${t.directKey} IS NOT NULL`),
    check(
      "conversation_direct_has_key",
      sql`(${t.kind} = 'direct') = (${t.directKey} IS NOT NULL)`,
    ),
    check(
      "conversation_group_has_name",
      sql`${t.kind} = 'direct' OR ${t.name} IS NOT NULL`,
    ),
  ],
);

export const conversationMembers = pgTable(
  "conversation_members",
  {
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    pinned: boolean().notNull().default(false),
    lastReadAt: timestamp("last_read_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    joinedAt: timestamp("joined_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.userId] }),
    index("conversation_member_user_idx").on(t.userId),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid().primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, {
      onDelete: "set null",
    }),
    body: text().notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("message_conversation_created_idx").on(t.conversationId, t.createdAt),
    check("message_body_length", sql`char_length(${t.body}) <= 4000`),
  ],
);

export type LinkPreviewData = {
  siteName: string;
  title: string;
  description?: string;
  image?: string;
};

export const messageAttachments = pgTable(
  "message_attachments",
  {
    id: uuid().primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    messageId: uuid("message_id").references(() => messages.id, {
      onDelete: "cascade",
    }),
    uploadedById: uuid("uploaded_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    kind: attachmentKindEnum().notNull(),
    name: varchar({ length: 255 }).notNull(),
    url: text(),
    storageKey: varchar("storage_key", { length: 255 }),
    resourceType: varchar("resource_type", { length: 16 }),
    format: varchar({ length: 16 }),
    size: integer(),
    mimeType: varchar("mime_type", { length: 127 }),
    pages: smallint(),
    duration: integer(),
    waveform: jsonb().$type<number[]>(),
    preview: jsonb().$type<LinkPreviewData>(),
    position: smallint().notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("attachment_message_idx").on(t.messageId),
    index("attachment_conversation_kind_idx").on(
      t.conversationId,
      t.kind,
      t.createdAt,
    ),
    index("attachment_pending_idx")
      .on(t.createdAt)
      .where(sql`${t.messageId} IS NULL`),
  ],
);

export type Conversation = typeof conversations.$inferSelect;
export type ConversationMember = typeof conversationMembers.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type MessageAttachment = typeof messageAttachments.$inferSelect;
export type ConversationKind = (typeof conversationKindEnum.enumValues)[number];
export type AttachmentKind = (typeof attachmentKindEnum.enumValues)[number];
