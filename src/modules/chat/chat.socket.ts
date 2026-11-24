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
  socketWorkspaceSchema,
} from "@/modules/chat/chat.schema";
import {
  deleteMessageService,
  markReadService,
  sendMessageService,
  userConversationIds,
} from "@/modules/chat/chat.service";
import type { Ack, AckResponse, AppSocket, ClientEventName } from "@/socket/events";
import { workspacePresence } from "@/socket/presence";
import { authenticate, scheduleExpiry } from "@/socket/session";

const noop: Ack = () => {};

type Bucket = { limit: number; windowMs: number };

const BUCKETS = {
  message: { limit: 20, windowMs: 10_000 },
  activity: { limit: 30, windowMs: 10_000 },
  default: { limit: 40, windowMs: 10_000 },
} satisfies Record<string, Bucket>;

type BucketName = keyof typeof BUCKETS;

const MAX_STRIKES = 20;

type Activity = "typing" | "recording";

const ACTIVITY_TTL_MS: Record<Activity, number> = {
  typing: 8_000,
  recording: 10_000,
};

const OTHER_ACTIVITY: Record<Activity, Activity> = {
  typing: "recording",
  recording: "typing",
};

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
  const activities = new Map<string, ReturnType<typeof setTimeout>>();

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

  const activityKey = (activity: Activity, conversationId: string) => `${activity}:${conversationId}`;

  const broadcastActivity = (activity: Activity, conversationId: string, active: boolean) => {
    const room = socket.to(conversationRoom(conversationId));
    if (activity === "typing") room.emit("typing", { conversationId, userId, typing: active });
    else room.emit("recording", { conversationId, userId, recording: active });
  };

  const stopActivity = (activity: Activity, conversationId: string) => {
    const key = activityKey(activity, conversationId);
    const timer = activities.get(key);
    if (!timer) return;
    clearTimeout(timer);
    activities.delete(key);
    broadcastActivity(activity, conversationId, false);
  };

  const startActivity = (activity: Activity, conversationId: string) => {
    inRoom(conversationId);
    stopActivity(OTHER_ACTIVITY[activity], conversationId);
    const key = activityKey(activity, conversationId);
    const already = activities.has(key);
    clearTimeout(activities.get(key));
    activities.set(
      key,
      setTimeout(() => stopActivity(activity, conversationId), ACTIVITY_TTL_MS[activity]),
    );
    if (!already) broadcastActivity(activity, conversationId, true);
    return { ttlMs: ACTIVITY_TTL_MS[activity] };
  };

  const stopAllActivities = (conversationId: string) => {
    stopActivity("typing", conversationId);
    stopActivity("recording", conversationId);
  };

  handle("message:send", "message", socketSendMessageSchema, async ({ conversationId, ...input }) => {
    inRoom(conversationId);
    stopAllActivities(conversationId);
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

  handle("typing:start", "activity", socketConversationSchema, async ({ conversationId }) =>
    startActivity("typing", conversationId),
  );

  handle("typing:stop", "activity", socketConversationSchema, async ({ conversationId }) => {
    stopActivity("typing", conversationId);
    return null;
  });

  handle("presence:workspace", "default", socketWorkspaceSchema, ({ workspaceId }) =>
    workspacePresence(userId, workspaceId),
  );

  handle("recording:start", "activity", socketConversationSchema, async ({ conversationId }) =>
    startActivity("recording", conversationId),
  );

  handle("recording:stop", "activity", socketConversationSchema, async ({ conversationId }) => {
    stopActivity("recording", conversationId);
    return null;
  });

  handle("session:refresh", "default", socketRefreshSchema, async ({ token }) => {
    const session = await authenticate(token);
    if (!session || session.userId !== userId) {
      throw new HttpError(401, "Session invalide ou expirée");
    }
    socket.data.sessionId = session.sessionId;
    socket.data.expiresAt = session.expiresAt;
    scheduleExpiry(socket);
    return { expiresAt: new Date(session.expiresAt) };
  });

  socket.on("disconnecting", () => {
    for (const key of [...activities.keys()]) {
      const [activity, conversationId] = key.split(":") as [Activity, string];
      stopActivity(activity, conversationId);
    }
  });

  const conversationIds = await ready;
  if (socket.connected) socket.emit("chat:ready", { conversationIds });
};
