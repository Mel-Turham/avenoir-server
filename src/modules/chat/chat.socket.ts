import type { ZodType, z } from "zod";
import { isProd } from "@/config/env";
import { type ErrorDetail, HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import { conversationRoom } from "@/lib/realtime";
import { toHttpError } from "@/middlewares/error-handler";
import {
  socketConversationSchema,
  socketDeleteMessageSchema,
  socketRefreshSchema,
  socketSendMessageSchema,
} from "@/modules/chat/chat.schema";
import {
  deleteMessageService,
  markReadService,
  sendMessageService,
  userConversationIds,
} from "@/modules/chat/chat.service";
import type { Ack, AckResponse, AppSocket, ClientEventName } from "@/socket/events";
import { authenticate, scheduleExpiry } from "@/socket/session";

const noop: Ack = () => {};

type Bucket = { limit: number; windowMs: number };

const BUCKETS = {
  message: { limit: 20, windowMs: 10_000 },
  typing: { limit: 30, windowMs: 10_000 },
  default: { limit: 40, windowMs: 10_000 },
} satisfies Record<string, Bucket>;

type BucketName = keyof typeof BUCKETS;

const MAX_STRIKES = 20;
const TYPING_TTL_MS = 8_000;

const createLimiter = () => {
  const windows = new Map<BucketName, { start: number; count: number }>();
  let strikes = 0;
  return {
    take(name: BucketName) {
      const { limit, windowMs } = BUCKETS[name];
      const now = Date.now();
      const current = windows.get(name);
      if (!current || now - current.start >= windowMs) {
        windows.set(name, { start: now, count: 1 });
        return true;
      }
      current.count += 1;
      if (current.count <= limit) return true;
      strikes += 1;
      return false;
    },
    get abusive() {
      return strikes >= MAX_STRIKES;
    },
  };
};

const toAckError = (err: unknown): AckResponse => {
  const { status, message, errors } = toHttpError(err);
  if (status >= 500) logger.error({ err }, "Erreur socket chat");
  return {
    ok: false,
    error: {
      status,
      message: status >= 500 && isProd ? "Erreur interne du serveur" : message,
      ...(errors ? { errors } : {}),
    },
  };
};

const parse = <S extends ZodType>(schema: S, payload: unknown): z.infer<S> => {
  const result = schema.safeParse(payload);
  if (result.success) return result.data;
  const errors: ErrorDetail[] = result.error.issues.map((issue) => ({
    source: "body",
    field: issue.path.join("."),
    message: issue.message,
  }));
  throw new HttpError(422, "Données invalides", errors);
};

export const registerChatHandlers = async (socket: AppSocket) => {
  const { userId } = socket.data;
  const limiter = createLimiter();
  const typing = new Map<string, ReturnType<typeof setTimeout>>();

  const ready = userConversationIds(userId).then((ids) => {
    socket.join(ids.map(conversationRoom));
    return ids;
  });

  const handle = <S extends ZodType>(
    event: ClientEventName,
    bucket: BucketName,
    schema: S,
    run: (input: z.infer<S>) => Promise<unknown>,
  ) => {
    socket.on(event, async (payload, maybeAck) => {
      const ack = typeof maybeAck === "function" ? maybeAck : noop;
      if (!limiter.take(bucket)) {
        ack({ ok: false, error: { status: 429, message: "Trop de requêtes, ralentissez un peu." } });
        if (limiter.abusive) socket.disconnect(true);
        return;
      }
      if (Date.now() >= socket.data.expiresAt) {
        ack({ ok: false, error: { status: 401, message: "Session expirée" } });
        socket.emit("session:expired");
        socket.disconnect(true);
        return;
      }
      try {
        await ready;
        const data = await run(parse(schema, payload));
        ack({ ok: true, data });
      } catch (err) {
        ack(toAckError(err));
      }
    });
  };

  const inRoom = (conversationId: string) => {
    if (!socket.rooms.has(conversationRoom(conversationId))) {
      throw new HttpError(404, "Conversation introuvable");
    }
  };

  const stopTyping = (conversationId: string, broadcast = true) => {
    const timer = typing.get(conversationId);
    if (!timer) return;
    clearTimeout(timer);
    typing.delete(conversationId);
    if (broadcast) {
      socket
        .to(conversationRoom(conversationId))
        .emit("typing", { conversationId, userId, typing: false });
    }
  };

  handle("message:send", "message", socketSendMessageSchema, async ({ conversationId, ...input }) => {
    inRoom(conversationId);
    stopTyping(conversationId);
    return sendMessageService(userId, conversationId, input);
  });

  handle("message:delete", "default", socketDeleteMessageSchema, ({ conversationId, messageId }) => {
    inRoom(conversationId);
    return deleteMessageService(userId, conversationId, messageId);
  });

  handle("conversation:read", "default", socketConversationSchema, ({ conversationId }) => {
    inRoom(conversationId);
    return markReadService(userId, conversationId);
  });

  handle("typing:start", "typing", socketConversationSchema, async ({ conversationId }) => {
    inRoom(conversationId);
    const already = typing.has(conversationId);
    clearTimeout(typing.get(conversationId));
    typing.set(
      conversationId,
      setTimeout(() => stopTyping(conversationId), TYPING_TTL_MS),
    );
    if (!already) {
      socket
        .to(conversationRoom(conversationId))
        .emit("typing", { conversationId, userId, typing: true });
    }
    return null;
  });

  handle("typing:stop", "typing", socketConversationSchema, async ({ conversationId }) => {
    stopTyping(conversationId);
    return null;
  });

  handle("session:refresh", "default", socketRefreshSchema, async ({ token }) => {
    const session = await authenticate(token);
    if (!session || session.userId !== userId) {
      throw new HttpError(401, "Session invalide ou expirée");
    }
    socket.data.expiresAt = session.expiresAt;
    scheduleExpiry(socket);
    return { expiresAt: new Date(session.expiresAt) };
  });

  socket.on("disconnecting", () => {
    for (const conversationId of [...typing.keys()]) stopTyping(conversationId);
  });

  const conversationIds = await ready;
  if (socket.connected) socket.emit("chat:ready", { conversationIds });
};
