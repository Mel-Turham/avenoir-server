import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db } from "@/config/db";
import {
  type ChatResourceType,
  deleteChatFile,
  deleteImage,
  uploadChatFile,
  uploadImage,
} from "@/lib/cloudinary";
import { HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import { canOrOwns } from "@/lib/permissions";
import { conversationRoom, emitToRoom, emitToUser, joinRoom, leaveRooms } from "@/lib/realtime";
import type { ChatUpload } from "@/middlewares/upload-chat-files";
import {
  type Conversation,
  conversationMembers,
  conversations,
  type Message,
  type MessageAttachment,
  messageAttachments,
  messages,
  workspaceMembers,
} from "@/models";
import {
  type MemberRead,
  type MessagePayload,
  toAttachment,
  toConversation,
  toMessage,
} from "@/modules/chat/chat.mapper";
import {
  type AddMembersInput,
  type AttachmentListQuery,
  type ConversationListQuery,
  type CreateConversationInput,
  type LinkAttachmentInput,
  MAX_GROUP_MEMBERS,
  type MessageListQuery,
  type SendMessageInput,
  type UpdateConversationInput,
  type UploadMetaInput,
} from "@/modules/chat/chat.schema";
import {
  markConversationNotificationsRead,
  notifyGroupAdded,
  notifyNewMessage,
  notifySafely,
} from "@/modules/notifications/notifications.service";
import { getAccess } from "@/modules/workspaces/workspaces.service";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const CONVERSATION_NOT_FOUND = "Conversation introuvable";
const MESSAGE_NOT_FOUND = "Message introuvable";
const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000;

const RESOURCE_TYPES: Record<ChatUpload["kind"], ChatResourceType> = {
  image: "image",
  audio: "video",
  file: "raw",
};

const fieldError = (field: string, message: string) =>
  new HttpError(422, message, [{ source: "body", field, message }]);

export const conversationAccess = async (
  userId: string,
  conversationId: string,
  workspaceId?: string,
) => {
  const [row] = await db
    .select({
      conversation: conversations,
      pinned: conversationMembers.pinned,
      lastReadAt: conversationMembers.lastReadAt,
      role: workspaceMembers.role,
    })
    .from(conversations)
    .innerJoin(
      conversationMembers,
      and(
        eq(conversationMembers.conversationId, conversations.id),
        eq(conversationMembers.userId, userId),
      ),
    )
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, conversations.workspaceId),
        eq(workspaceMembers.userId, userId),
      ),
    )
    .where(
      and(
        eq(conversations.id, conversationId),
        workspaceId ? eq(conversations.workspaceId, workspaceId) : undefined,
      ),
    );
  if (!row) throw new HttpError(404, CONVERSATION_NOT_FOUND);
  return row;
};

const loadMembers = async (conversationIds: string[]) => {
  const map = new Map<string, MemberRead[]>();
  if (conversationIds.length === 0) return map;
  const rows = await db
    .select({
      conversationId: conversationMembers.conversationId,
      userId: conversationMembers.userId,
      lastReadAt: conversationMembers.lastReadAt,
    })
    .from(conversationMembers)
    .where(inArray(conversationMembers.conversationId, conversationIds))
    .orderBy(asc(conversationMembers.joinedAt), asc(conversationMembers.userId));
  for (const row of rows) {
    map.set(row.conversationId, [...(map.get(row.conversationId) ?? []), row]);
  }
  return map;
};

const loadAttachments = async (messageIds: string[]) => {
  const map = new Map<string, MessageAttachment[]>();
  if (messageIds.length === 0) return map;
  const rows = await db
    .select()
    .from(messageAttachments)
    .where(inArray(messageAttachments.messageId, messageIds));
  for (const row of rows) {
    if (!row.messageId) continue;
    map.set(row.messageId, [...(map.get(row.messageId) ?? []), row]);
  }
  return map;
};

const presentMessages = async (rows: Message[], members: Map<string, MemberRead[]>) => {
  const attachments = await loadAttachments(rows.map((m) => m.id));
  return rows.map((message) =>
    toMessage(
      message,
      attachments.get(message.id) ?? [],
      members.get(message.conversationId) ?? [],
    ),
  );
};

const unreadCounts = async (userId: string, conversationIds: string[]) => {
  const map = new Map<string, number>();
  if (conversationIds.length === 0) return map;
  const rows = await db
    .select({ conversationId: messages.conversationId, value: count() })
    .from(messages)
    .innerJoin(
      conversationMembers,
      and(
        eq(conversationMembers.conversationId, messages.conversationId),
        eq(conversationMembers.userId, userId),
      ),
    )
    .where(
      and(
        inArray(messages.conversationId, conversationIds),
        gt(messages.createdAt, conversationMembers.lastReadAt),
        or(isNull(messages.authorId), ne(messages.authorId, userId)),
      ),
    )
    .groupBy(messages.conversationId);
  for (const row of rows) map.set(row.conversationId, row.value);
  return map;
};

const lastMessages = async (conversationIds: string[]) => {
  if (conversationIds.length === 0) return [];
  return db
    .selectDistinctOn([messages.conversationId])
    .from(messages)
    .where(inArray(messages.conversationId, conversationIds))
    .orderBy(messages.conversationId, desc(messages.createdAt), desc(messages.id));
};

const presentConversations = async (
  userId: string,
  rows: { conversation: Conversation; pinned: boolean }[],
) => {
  const ids = rows.map((r) => r.conversation.id);
  const [members, unread, latest] = await Promise.all([
    loadMembers(ids),
    unreadCounts(userId, ids),
    lastMessages(ids),
  ]);
  const presented = await presentMessages(latest, members);
  const byConversation = new Map(presented.map((m) => [m.conversationId, m]));
  return rows.map(({ conversation, pinned }) =>
    toConversation(conversation, {
      memberIds: (members.get(conversation.id) ?? []).map((m) => m.userId),
      pinned,
      unreadCount: unread.get(conversation.id) ?? 0,
      lastMessage: byConversation.get(conversation.id) ?? null,
    }),
  );
};

const presentConversation = async (
  userId: string,
  conversation: Conversation,
  pinned: boolean,
) => {
  const [presented] = await presentConversations(userId, [{ conversation, pinned }]);
  if (!presented) throw new HttpError(404, CONVERSATION_NOT_FOUND);
  return presented;
};

export const listConversationsService = async (
  userId: string,
  workspaceId: string,
  { kind }: ConversationListQuery,
) => {
  await getAccess(workspaceId, userId);
  const rows = await db
    .select({ conversation: conversations, pinned: conversationMembers.pinned })
    .from(conversations)
    .innerJoin(
      conversationMembers,
      and(
        eq(conversationMembers.conversationId, conversations.id),
        eq(conversationMembers.userId, userId),
      ),
    )
    .where(
      and(
        eq(conversations.workspaceId, workspaceId),
        kind ? eq(conversations.kind, kind) : undefined,
      ),
    )
    .orderBy(
      desc(conversationMembers.pinned),
      sql`coalesce(${conversations.lastMessageAt}, ${conversations.createdAt}) desc`,
      asc(conversations.id),
    );
  return { conversations: await presentConversations(userId, rows) };
};

export const getConversationService = async (
  userId: string,
  workspaceId: string,
  conversationId: string,
) => {
  const access = await conversationAccess(userId, conversationId, workspaceId);
  return presentConversation(userId, access.conversation, access.pinned);
};

const assertWorkspaceMembers = async (workspaceId: string, memberIds: string[]) => {
  const rows = await db
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        inArray(workspaceMembers.userId, memberIds),
      ),
    );
  const known = new Set(rows.map((r) => r.userId));
  const unknown = memberIds.filter((id) => !known.has(id));
  if (unknown.length > 0) {
    throw new HttpError(
      422,
      "Certains membres ne font pas partie de l'espace.",
      memberIds.flatMap((id, index) =>
        known.has(id)
          ? []
          : [
              {
                source: "body" as const,
                field: `memberIds.${index}`,
                message: "Ce membre ne fait pas partie de l'espace.",
              },
            ],
      ),
    );
  }
};

const directKeyOf = (a: string, b: string) => [a, b].sort().join(":");

const findDirect = (workspaceId: string, directKey: string) =>
  db.query.conversations.findFirst({
    where: and(eq(conversations.workspaceId, workspaceId), eq(conversations.directKey, directKey)),
  });

const ensureMembers = async (conversationId: string, userIds: string[]) => {
  const rows = await db
    .insert(conversationMembers)
    .values(userIds.map((userId) => ({ conversationId, userId })))
    .onConflictDoNothing()
    .returning({ userId: conversationMembers.userId });
  return rows.map((r) => r.userId);
};

const announceConversation = async (conversation: Conversation, userIds: string[]) => {
  const [first] = userIds;
  if (!first) return;
  const [payload] = await presentConversations(first, [{ conversation, pinned: false }]);
  if (!payload) return;
  joinRoom(userIds, conversationRoom(conversation.id));
  for (const memberId of userIds) {
    emitToUser(memberId, "conversation:new", { ...payload, unreadCount: 0 });
  }
};

export const createConversationService = async (
  userId: string,
  workspaceId: string,
  input: CreateConversationInput,
) => {
  await getAccess(workspaceId, userId);
  const others = input.memberIds.filter((id) => id !== userId);

  if (input.kind === "direct" && others.length !== 1) {
    throw fieldError("memberIds", "Un message direct se fait avec un seul membre.");
  }
  if (input.kind === "group" && others.length < 2) {
    throw fieldError("memberIds", "Un groupe réunit au moins deux autres membres.");
  }
  await assertWorkspaceMembers(workspaceId, others);
  const memberIds = [userId, ...others];

  if (input.kind === "direct") {
    const directKey = directKeyOf(userId, others[0] as string);
    let conversation = await findDirect(workspaceId, directKey);
    let created = false;
    if (!conversation) {
      const [inserted] = await db
        .insert(conversations)
        .values({ workspaceId, kind: "direct", directKey, createdById: userId })
        .onConflictDoNothing()
        .returning();
      conversation = inserted ?? (await findDirect(workspaceId, directKey));
      created = Boolean(inserted);
    }
    if (!conversation) throw new HttpError(500, "Impossible de créer la conversation");
    const added = await ensureMembers(conversation.id, memberIds);
    if (added.length > 0) await announceConversation(conversation, added);
    const access = await conversationAccess(userId, conversation.id, workspaceId);
    return {
      created,
      conversation: await presentConversation(userId, conversation, access.pinned),
    };
  }

  const conversation = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(conversations)
      .values({
        workspaceId,
        kind: "group",
        name: input.name ?? null,
        description: input.description ?? null,
        color: input.color ?? "blue",
        createdById: userId,
      })
      .returning();
    if (!inserted) throw new HttpError(500, "Impossible de créer la conversation");
    await tx
      .insert(conversationMembers)
      .values(memberIds.map((id) => ({ conversationId: inserted.id, userId: id })));
    return inserted;
  });

  await announceConversation(conversation, memberIds);
  notifySafely(() =>
    notifyGroupAdded({
      workspaceId,
      conversationId: conversation.id,
      conversationName: conversation.name ?? "Groupe",
      actorId: userId,
      userIds: others,
    }),
  );
  return { created: true, conversation: await presentConversation(userId, conversation, false) };
};

const canManageGroup = (
  access: Awaited<ReturnType<typeof conversationAccess>>,
  userId: string,
) =>
  canOrOwns(access.role, "groups:manage:any", access.conversation.createdById, userId);

const groupManagerAccess = async (userId: string, workspaceId: string, conversationId: string) => {
  const access = await conversationAccess(userId, conversationId, workspaceId);
  if (access.conversation.kind !== "group") {
    throw new HttpError(400, "Seuls les groupes peuvent être modifiés.");
  }
  if (!canManageGroup(access, userId)) {
    throw new HttpError(
      403,
      "Seuls la personne qui a créé le groupe, l'owner et les admins peuvent le modifier.",
    );
  }
  return access;
};

const saveGroup = async (
  userId: string,
  conversationId: string,
  pinned: boolean,
  values: Partial<Pick<Conversation, "name" | "description" | "color" | "image">>,
) => {
  const [updated] = await db
    .update(conversations)
    .set(values)
    .where(eq(conversations.id, conversationId))
    .returning();
  if (!updated) throw new HttpError(404, CONVERSATION_NOT_FOUND);

  emitToRoom(conversationRoom(conversationId), "conversation:updated", {
    conversationId,
    name: updated.name,
    description: updated.description,
    color: updated.color,
    image: updated.image,
  });
  return presentConversation(userId, updated, pinned);
};

export const updateConversationService = async (
  userId: string,
  workspaceId: string,
  conversationId: string,
  input: UpdateConversationInput,
) => {
  const access = await groupManagerAccess(userId, workspaceId, conversationId);
  return saveGroup(userId, conversationId, access.pinned, input);
};

export const updateConversationImageService = async (
  userId: string,
  workspaceId: string,
  conversationId: string,
  buffer: Buffer,
) => {
  const access = await groupManagerAccess(userId, workspaceId, conversationId);
  const uploaded = await uploadImage("conversation", conversationId, buffer).catch((err) => {
    logger.error({ err }, "Échec de l'envoi de l'image du groupe");
    throw new HttpError(502, "Impossible d'enregistrer l'image, réessayez.");
  });
  return saveGroup(userId, conversationId, access.pinned, { image: uploaded.secure_url });
};

export const removeConversationImageService = async (
  userId: string,
  workspaceId: string,
  conversationId: string,
) => {
  const access = await groupManagerAccess(userId, workspaceId, conversationId);
  if (access.conversation.image) {
    await deleteImage("conversation", conversationId).catch((err) =>
      logger.warn({ err }, "Suppression de l'image du groupe échouée"),
    );
  }
  return saveGroup(userId, conversationId, access.pinned, { image: null });
};

const groupMemberIds = async (conversationId: string) => {
  const rows = await db
    .select({ userId: conversationMembers.userId })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  return rows.map((r) => r.userId);
};

export const addGroupMembersService = async (
  userId: string,
  workspaceId: string,
  conversationId: string,
  input: AddMembersInput,
) => {
  const access = await groupManagerAccess(userId, workspaceId, conversationId);
  const current = new Set(await groupMemberIds(conversationId));
  const candidates = input.memberIds.filter((id) => !current.has(id));
  if (current.size + candidates.length > MAX_GROUP_MEMBERS) {
    throw fieldError("memberIds", `${MAX_GROUP_MEMBERS} membres maximum.`);
  }
  if (candidates.length > 0) {
    await assertWorkspaceMembers(workspaceId, candidates);
    const added = await ensureMembers(conversationId, candidates);
    if (added.length > 0) {
      emitToRoom(conversationRoom(conversationId), "conversation:members", {
        conversationId,
        memberIds: [...current, ...added],
      });
      await announceConversation(access.conversation, added);
      notifySafely(() =>
        notifyGroupAdded({
          workspaceId,
          conversationId,
          conversationName: access.conversation.name ?? "Groupe",
          actorId: userId,
          userIds: added,
        }),
      );
    }
  }
  return presentConversation(userId, access.conversation, access.pinned);
};

export const removeGroupMemberService = async (
  userId: string,
  workspaceId: string,
  conversationId: string,
  memberId: string,
) => {
  const access = await conversationAccess(userId, conversationId, workspaceId);
  if (access.conversation.kind !== "group") {
    throw new HttpError(400, "On ne peut pas quitter un message direct.");
  }
  if (memberId !== userId && !canManageGroup(access, userId)) {
    throw new HttpError(
      403,
      "Seuls la personne qui a créé le groupe, l'owner et les admins peuvent retirer un membre.",
    );
  }
  const [removed] = await db
    .delete(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, memberId),
      ),
    )
    .returning({ userId: conversationMembers.userId });
  if (!removed) throw new HttpError(404, "Ce membre ne fait pas partie du groupe.");
  announceMemberRemoved(memberId, [conversationId]);
};

export const setPinnedService = async (
  userId: string,
  workspaceId: string,
  conversationId: string,
  pinned: boolean,
) => {
  await conversationAccess(userId, conversationId, workspaceId);
  await db
    .update(conversationMembers)
    .set({ pinned })
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, userId),
      ),
    );
  emitToUser(userId, "conversation:pinned", { conversationId, pinned });
  return { conversationId, pinned };
};

export const markReadService = async (
  userId: string,
  conversationId: string,
  workspaceId?: string,
) => {
  await conversationAccess(userId, conversationId, workspaceId);
  notifySafely(() => markConversationNotificationsRead(userId, conversationId));
  const [row] = await db
    .update(conversationMembers)
    .set({ lastReadAt: sql`greatest(${conversationMembers.lastReadAt}, now())` })
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, userId),
      ),
    )
    .returning({ lastReadAt: conversationMembers.lastReadAt });
  const payload = { conversationId, userId, readAt: row?.lastReadAt ?? new Date() };
  emitToRoom(conversationRoom(conversationId), "conversation:read", payload);
  return payload;
};

const cursorOf = async (conversationId: string, messageId: string) => {
  const cursor = await db.query.messages.findFirst({
    where: and(eq(messages.conversationId, conversationId), eq(messages.id, messageId)),
    columns: { id: true, createdAt: true },
  });
  if (!cursor) throw new HttpError(422, "Curseur invalide.");
  return cursor;
};

export const listMessagesService = async (
  userId: string,
  workspaceId: string,
  conversationId: string,
  { before, limit }: MessageListQuery,
) => {
  await conversationAccess(userId, conversationId, workspaceId);
  const cursor = before ? await cursorOf(conversationId, before) : null;
  const rows = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        cursor
          ? or(
              lt(messages.createdAt, cursor.createdAt),
              and(eq(messages.createdAt, cursor.createdAt), lt(messages.id, cursor.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse();
  const members = await loadMembers([conversationId]);
  return {
    messages: await presentMessages(page, members),
    nextCursor: hasMore ? (page[0]?.id ?? null) : null,
  };
};

const linkMatchesBody = (url: string, body: string) => {
  const bare = url.replace(/^https?:\/\//i, "").replace(/\/+$/, "").toLowerCase();
  return bare.length > 0 && body.toLowerCase().includes(bare);
};

const hostnameOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

const insertLink = (tx: Tx, conversationId: string, messageId: string, userId: string, link: LinkAttachmentInput, position: number) =>
  tx.insert(messageAttachments).values({
    conversationId,
    messageId,
    uploadedById: userId,
    kind: "link",
    name: (link.name ?? hostnameOf(link.url)).slice(0, 255),
    url: link.url,
    preview: link.preview ?? null,
    position,
  });

export const sendMessageService = async (
  userId: string,
  conversationId: string,
  input: SendMessageInput,
  workspaceId?: string,
) => {
  const { conversation } = await conversationAccess(userId, conversationId, workspaceId);
  if (input.link && !linkMatchesBody(input.link.url, input.body)) {
    throw fieldError("link.url", "Le lien doit figurer dans le message.");
  }

  const sentAt = new Date();
  const message = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(messages)
      .values({ conversationId, authorId: userId, body: input.body, createdAt: sentAt })
      .returning();
    if (!inserted) throw new HttpError(500, "Impossible d'envoyer le message");

    for (const [position, attachmentId] of input.attachmentIds.entries()) {
      const [claimed] = await tx
        .update(messageAttachments)
        .set({ messageId: inserted.id, position })
        .where(
          and(
            eq(messageAttachments.id, attachmentId),
            eq(messageAttachments.conversationId, conversationId),
            eq(messageAttachments.uploadedById, userId),
            isNull(messageAttachments.messageId),
          ),
        )
        .returning({ id: messageAttachments.id });
      if (!claimed) {
        throw fieldError(
          `attachmentIds.${position}`,
          "Cette pièce jointe est introuvable ou déjà utilisée.",
        );
      }
    }
    if (input.link) {
      await insertLink(tx, conversationId, inserted.id, userId, input.link, input.attachmentIds.length);
    }

    await tx
      .update(conversations)
      .set({ lastMessageAt: sentAt })
      .where(eq(conversations.id, conversationId));
    await tx
      .update(conversationMembers)
      .set({ lastReadAt: sql`greatest(${conversationMembers.lastReadAt}, ${sentAt.toISOString()}::timestamptz)` })
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          eq(conversationMembers.userId, userId),
        ),
      );
    return inserted;
  });

  const members = await loadMembers([conversationId]);
  const [payload] = await presentMessages([message], members);
  if (!payload) throw new HttpError(500, "Impossible d'envoyer le message");

  emitToRoom(conversationRoom(conversationId), "message:new", {
    message: payload,
    ...(input.clientId ? { clientId: input.clientId } : {}),
  });
  notifySafely(() =>
    notifyNewMessage({
      workspaceId: conversation.workspaceId,
      conversationId,
      conversationName: conversation.kind === "group" ? conversation.name : null,
      authorId: userId,
      recipientIds: (members.get(conversationId) ?? []).map((m) => m.userId),
      body: payload.body,
      attachmentKinds: payload.attachments.map((a) => a.kind),
    }),
  );
  return payload;
};

const destroyStored = (rows: Pick<MessageAttachment, "storageKey" | "resourceType">[]) => {
  for (const row of rows) {
    if (!row.storageKey || !row.resourceType) continue;
    deleteChatFile(row.storageKey, row.resourceType as ChatResourceType).catch((err) =>
      logger.warn({ err, storageKey: row.storageKey }, "Suppression Cloudinary échouée"),
    );
  }
};

export const deleteMessageService = async (
  userId: string,
  conversationId: string,
  messageId: string,
  workspaceId?: string,
) => {
  await conversationAccess(userId, conversationId, workspaceId);
  const message = await db.query.messages.findFirst({
    where: and(eq(messages.conversationId, conversationId), eq(messages.id, messageId)),
  });
  if (!message) throw new HttpError(404, MESSAGE_NOT_FOUND);
  if (message.authorId !== userId) {
    throw new HttpError(403, "Vous ne pouvez supprimer que vos propres messages.");
  }

  const stored = await db.transaction(async (tx) => {
    const files = await tx
      .select({
        storageKey: messageAttachments.storageKey,
        resourceType: messageAttachments.resourceType,
      })
      .from(messageAttachments)
      .where(eq(messageAttachments.messageId, messageId));
    await tx.delete(messages).where(eq(messages.id, messageId));
    const [latest] = await tx
      .select({ createdAt: messages.createdAt })
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(desc(messages.createdAt))
      .limit(1);
    await tx
      .update(conversations)
      .set({ lastMessageAt: latest?.createdAt ?? null })
      .where(eq(conversations.id, conversationId));
    return files;
  });

  destroyStored(stored);
  const payload = { conversationId, messageId };
  emitToRoom(conversationRoom(conversationId), "message:deleted", payload);
  return payload;
};

const purgeStaleUploads = async () => {
  const stale = await db
    .delete(messageAttachments)
    .where(
      inArray(
        messageAttachments.id,
        db
          .select({ id: messageAttachments.id })
          .from(messageAttachments)
          .where(
            and(
              isNull(messageAttachments.messageId),
              lt(messageAttachments.createdAt, new Date(Date.now() - STALE_UPLOAD_MS)),
            ),
          )
          .limit(50),
      ),
    )
    .returning({
      storageKey: messageAttachments.storageKey,
      resourceType: messageAttachments.resourceType,
    });
  destroyStored(stale);
};

export const uploadAttachmentsService = async (
  userId: string,
  workspaceId: string,
  conversationId: string,
  uploads: ChatUpload[],
  meta: UploadMetaInput,
) => {
  await conversationAccess(userId, conversationId, workspaceId);
  purgeStaleUploads().catch((err) => logger.warn({ err }, "Purge des pièces jointes échouée"));

  const results = await Promise.allSettled(
    uploads.map(async (upload) => {
      const id = randomUUID();
      const resourceType = RESOURCE_TYPES[upload.kind];
      const key = resourceType === "raw" ? `${id}.${upload.extension}` : id;
      const result = await uploadChatFile(conversationId, key, resourceType, upload.buffer);
      return { id, upload, resourceType, result };
    }),
  );

  const uploaded = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const failed = results.find((r) => r.status === "rejected");
  if (failed) {
    destroyStored(uploaded.map((u) => ({ storageKey: u.result.public_id, resourceType: u.resourceType })));
    logger.error({ err: failed.reason }, "Upload Cloudinary échoué");
    throw new HttpError(502, "L'envoi des fichiers a échoué, réessayez.");
  }

  try {
    const rows = await db
      .insert(messageAttachments)
      .values(
        uploaded.map(({ id, upload, resourceType, result }) => ({
          id,
          conversationId,
          uploadedById: userId,
          kind: upload.kind,
          name: upload.name,
          storageKey: result.public_id,
          resourceType,
          format: result.format ?? upload.extension,
          size: upload.size,
          mimeType: upload.mimeType,
          pages: typeof result.pages === "number" && result.pages > 0 ? result.pages : null,
          duration:
            upload.kind === "audio"
              ? Math.round(
                  typeof result.duration === "number" ? result.duration : (meta.duration ?? 0),
                )
              : null,
          waveform: upload.kind === "audio" ? (meta.waveform ?? null) : null,
        })),
      )
      .returning();
    return { attachments: rows.map(toAttachment) };
  } catch (error) {
    destroyStored(uploaded.map((u) => ({ storageKey: u.result.public_id, resourceType: u.resourceType })));
    throw error;
  }
};

export const listAttachmentsService = async (
  userId: string,
  workspaceId: string,
  conversationId: string,
  { kind, before, limit }: AttachmentListQuery,
) => {
  await conversationAccess(userId, conversationId, workspaceId);
  const cursor = before
    ? await db.query.messageAttachments.findFirst({
        where: and(
          eq(messageAttachments.conversationId, conversationId),
          eq(messageAttachments.id, before),
        ),
        columns: { id: true, createdAt: true },
      })
    : null;
  if (before && !cursor) throw new HttpError(422, "Curseur invalide.");

  const rows = await db
    .select()
    .from(messageAttachments)
    .where(
      and(
        eq(messageAttachments.conversationId, conversationId),
        sql`${messageAttachments.messageId} IS NOT NULL`,
        kind ? eq(messageAttachments.kind, kind) : undefined,
        cursor
          ? or(
              lt(messageAttachments.createdAt, cursor.createdAt),
              and(
                eq(messageAttachments.createdAt, cursor.createdAt),
                lt(messageAttachments.id, cursor.id),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(messageAttachments.createdAt), desc(messageAttachments.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  return {
    attachments: page.map((row) => ({ ...toAttachment(row), messageId: row.messageId })),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
};

export const userConversationIds = async (userId: string) => {
  const rows = await db
    .select({ id: conversationMembers.conversationId })
    .from(conversationMembers)
    .innerJoin(conversations, eq(conversations.id, conversationMembers.conversationId))
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, conversations.workspaceId),
        eq(workspaceMembers.userId, userId),
      ),
    )
    .where(eq(conversationMembers.userId, userId));
  return rows.map((r) => r.id);
};

export const removeFromWorkspaceConversations = async (
  tx: Tx,
  workspaceId: string,
  userId: string,
) => {
  const rows = await tx
    .delete(conversationMembers)
    .where(
      and(
        eq(conversationMembers.userId, userId),
        inArray(
          conversationMembers.conversationId,
          tx
            .select({ id: conversations.id })
            .from(conversations)
            .where(eq(conversations.workspaceId, workspaceId)),
        ),
      ),
    )
    .returning({ conversationId: conversationMembers.conversationId });
  return rows.map((r) => r.conversationId);
};

export const announceMemberRemoved = (userId: string, conversationIds: string[]) => {
  if (conversationIds.length === 0) return;
  leaveRooms(userId, conversationIds.map(conversationRoom));
  for (const conversationId of conversationIds) {
    emitToRoom(conversationRoom(conversationId), "conversation:member-removed", {
      conversationId,
      userId,
    });
    emitToUser(userId, "conversation:removed", { conversationId });
  }
};

export type { MessagePayload };
