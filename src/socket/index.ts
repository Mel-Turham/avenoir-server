import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { env } from "@/config/env";
import { logger } from "@/lib/logger";
import { setRealtimeServer, userRoom } from "@/lib/realtime";
import { registerChatHandlers } from "@/modules/chat/chat.socket";
import { watchUserMailboxes } from "@/modules/mail/providers/imap/imap.realtime";
import type { AppServer } from "@/socket/events";
import {
  connectionCount,
  presenceOf,
  trackConnect,
  trackDisconnect,
  userWorkspaceIds,
  workspaceRoom,
} from "@/socket/presence";
import { authenticate, scheduleExpiry } from "@/socket/session";

const MAX_SOCKETS_PER_USER = 10;

const authError = (message: string, code: string) =>
  Object.assign(new Error(message), { data: { code } });

export const createSocketServer = (httpServer: HttpServer) => {
  const io: AppServer = new Server(httpServer, {
    path: "/socket.io",
    serveClient: false,
    cors: {
      origin: env.CORS_ORIGINS,
      credentials: true,
      methods: ["GET", "POST"],
    },
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      callback(null, !origin || env.CORS_ORIGINS.includes(origin));
    },
    maxHttpBufferSize: 64 * 1024,
    pingInterval: 25_000,
    pingTimeout: 20_000,
    connectTimeout: 10_000,
    perMessageDeflate: false,
  });

  io.use(async (socket, next) => {
    const session = await authenticate(socket.handshake.auth?.token);
    if (!session) return next(authError("Session invalide ou expirée", "UNAUTHORIZED"));
    if (connectionCount(session.userId) >= MAX_SOCKETS_PER_USER) {
      return next(authError("Trop de connexions simultanées", "TOO_MANY_CONNECTIONS"));
    }
    socket.data.userId = session.userId;
    socket.data.sessionId = session.sessionId;
    socket.data.expiresAt = session.expiresAt;
    next();
  });

  io.on("connection", (socket) => {
    const { userId } = socket.data;
    const cameOnline = trackConnect(userId);
    socket.join(userRoom(userId));
    scheduleExpiry(socket);
    if (cameOnline) {
      watchUserMailboxes(userId).catch((err) =>
        logger.warn({ err: err instanceof Error ? err.message : err }, "Surveillance des boîtes mail impossible"),
      );
    }

    const workspaceRooms = userWorkspaceIds(userId)
      .then((ids) => {
        const rooms = ids.map(workspaceRoom);
        if (rooms.length === 0) return rooms;
        socket.join(rooms);
        if (cameOnline) socket.to(rooms).emit("presence", presenceOf(userId));
        return rooms;
      })
      .catch((err) => {
        logger.error({ err }, "Présence : espaces introuvables");
        return [] as string[];
      });

    socket.on("disconnect", () => {
      clearTimeout(socket.data.expiryTimer);
      const lastSeenAt = trackDisconnect(userId);
      if (!lastSeenAt) return;
      workspaceRooms.then((rooms) => {
        if (rooms.length) io.to(rooms).emit("presence", { userId, online: false, lastSeenAt });
      });
    });

    registerChatHandlers(socket).catch((err) => {
      logger.error({ err }, "Initialisation du chat temps réel échouée");
      socket.disconnect(true);
    });
  });

  io.engine.on("connection_error", (err: { code: number; message: string }) => {
    logger.debug({ code: err.code, message: err.message }, "Connexion socket refusée");
  });

  setRealtimeServer(io);
  return io;
};
