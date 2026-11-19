import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { env } from "@/config/env";
import { logger } from "@/lib/logger";
import { setRealtimeServer, userRoom } from "@/lib/realtime";
import { registerChatHandlers } from "@/modules/chat/chat.socket";
import type { AppServer } from "@/socket/events";
import { authenticate, scheduleExpiry } from "@/socket/session";

const MAX_SOCKETS_PER_USER = 10;
const connections = new Map<string, number>();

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
    if ((connections.get(session.userId) ?? 0) >= MAX_SOCKETS_PER_USER) {
      return next(authError("Trop de connexions simultanées", "TOO_MANY_CONNECTIONS"));
    }
    socket.data.userId = session.userId;
    socket.data.expiresAt = session.expiresAt;
    next();
  });

  io.on("connection", (socket) => {
    const { userId } = socket.data;
    connections.set(userId, (connections.get(userId) ?? 0) + 1);
    socket.join(userRoom(userId));
    scheduleExpiry(socket);

    socket.on("disconnect", () => {
      clearTimeout(socket.data.expiryTimer);
      const remaining = (connections.get(userId) ?? 1) - 1;
      if (remaining > 0) connections.set(userId, remaining);
      else connections.delete(userId);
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
