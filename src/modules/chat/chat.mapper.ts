import { type ChatResourceType, signedChatUrl } from "@/lib/cloudinary";
import type { Conversation, Message, MessageAttachment } from "@/models";

export type MemberRead = { userId: string; lastReadAt: Date };

const fileUrl = (attachment: MessageAttachment) => {
  if (attachment.kind === "link") return attachment.url ?? undefined;
  if (!attachment.storageKey || !attachment.resourceType) return undefined;
  return signedChatUrl(
    attachment.storageKey,
    attachment.resourceType as ChatResourceType,
    attachment.format,
  );
};

export const toAttachment = (attachment: MessageAttachment) => ({
  id: attachment.id,
  kind: attachment.kind,
  name: attachment.name,
  ...optional("url", fileUrl(attachment)),
  ...optional("size", attachment.size),
  ...optional("mimeType", attachment.mimeType),
  ...optional("pages", attachment.pages),
  ...optional("duration", attachment.duration),
  ...optional("waveform", attachment.waveform),
  ...optional("preview", attachment.preview),
});

function optional<K extends string, V>(key: K, value: V | null | undefined) {
  return (value === null || value === undefined ? {} : { [key]: value }) as
    | Record<K, V>
    | Record<never, never>;
}

export const readByOf = (message: Message, members: MemberRead[]) => {
  const ids = message.authorId ? [message.authorId] : [];
  for (const member of members) {
    if (member.userId !== message.authorId && member.lastReadAt >= message.createdAt) {
      ids.push(member.userId);
    }
  }
  return ids;
};

export const toMessage = (
  message: Message,
  attachments: MessageAttachment[],
  members: MemberRead[],
) => ({
  id: message.id,
  conversationId: message.conversationId,
  authorId: message.authorId,
  body: message.body,
  sentAt: message.createdAt,
  attachments: [...attachments]
    .sort((a, b) => a.position - b.position)
    .map(toAttachment),
  readBy: readByOf(message, members),
});

export type MessagePayload = ReturnType<typeof toMessage>;

export const toConversation = (
  conversation: Conversation,
  view: {
    memberIds: string[];
    pinned: boolean;
    unreadCount: number;
    lastMessage: MessagePayload | null;
  },
) => ({
  id: conversation.id,
  workspaceId: conversation.workspaceId,
  kind: conversation.kind,
  ...optional("name", conversation.name),
  ...optional("description", conversation.description),
  ...optional("color", conversation.color),
  ...optional("image", conversation.image),
  memberIds: view.memberIds,
  pinned: view.pinned,
  createdById: conversation.createdById,
  createdAt: conversation.createdAt,
  lastMessageAt: conversation.lastMessageAt,
  unreadCount: view.unreadCount,
  lastMessage: view.lastMessage,
  typingIds: [] as string[],
  recordingIds: [] as string[],
});

export type ConversationPayload = ReturnType<typeof toConversation>;
