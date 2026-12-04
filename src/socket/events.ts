import type { Server, Socket } from "socket.io";
import type { ErrorDetail } from "@/lib/http-error";
import type { Conversation } from "@/models";
import type { ConversationPayload, MessagePayload } from "@/modules/chat/chat.mapper";
import type { MailSummary } from "@/modules/mail/mail.mapper";
import type { NotificationView } from "@/modules/notifications/notifications.mapper";

export type AckResponse =
  | { ok: true; data: unknown }
  | { ok: false; error: { status: number; message: string; errors?: ErrorDetail[] } };

export type Ack = (response: AckResponse) => void;

type ClientEvent = (payload: unknown, ack?: Ack) => void;

export type ClientToServerEvents = {
  "message:send": ClientEvent;
  "message:delete": ClientEvent;
  "conversation:read": ClientEvent;
  "typing:start": ClientEvent;
  "typing:stop": ClientEvent;
  "recording:start": ClientEvent;
  "recording:stop": ClientEvent;
  "presence:workspace": ClientEvent;
  "session:refresh": ClientEvent;
};

export type ClientEventName = keyof ClientToServerEvents;

type ConversationRef = { conversationId: string };

export type ServerToClientEvents = {
  "session:expired": () => void;
  "session:revoked": () => void;
  "calendar:synced": (payload: { workspaceId: string; syncedAt: Date }) => void;
  "chat:ready": (payload: { conversationIds: string[] }) => void;
  "conversation:new": (payload: ConversationPayload) => void;
  "conversation:updated": (
    payload: ConversationRef & Pick<Conversation, "name" | "description" | "color" | "image">,
  ) => void;
  "conversation:members": (payload: ConversationRef & { memberIds: string[] }) => void;
  "conversation:pinned": (payload: ConversationRef & { pinned: boolean }) => void;
  "conversation:read": (payload: ConversationRef & { userId: string; readAt: Date }) => void;
  "conversation:removed": (payload: ConversationRef) => void;
  "conversation:member-removed": (payload: ConversationRef & { userId: string }) => void;
  "message:new": (payload: { message: MessagePayload; clientId?: string }) => void;
  "message:deleted": (payload: ConversationRef & { messageId: string }) => void;
  typing: (payload: ConversationRef & { userId: string; typing: boolean }) => void;
  recording: (payload: ConversationRef & { userId: string; recording: boolean }) => void;
  presence: (payload: { userId: string; online: boolean; lastSeenAt: Date | null }) => void;
  "notification:new": (payload: NotificationView) => void;
  "notification:updated": (payload: NotificationView) => void;
  "notification:deleted": (payload: { id: string }) => void;
  "notification:read-all": (payload: { ids: string[]; readAt: Date }) => void;
  "mail:received": (payload: { accountId: string; message: MailSummary }) => void;
  "mail:changed": (payload: { accountId: string; ids: string[]; removed: string[] }) => void;
};

export type ServerEventName = keyof ServerToClientEvents;

export type ServerEventPayload<E extends ServerEventName> = Parameters<ServerToClientEvents[E]>;

type InterServerEvents = Record<string, never>;

export type SocketData = {
  userId: string;
  sessionId?: string;
  expiresAt: number;
  expiryTimer?: ReturnType<typeof setTimeout>;
};

export type AppServer = Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;

export type AppSocket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;
