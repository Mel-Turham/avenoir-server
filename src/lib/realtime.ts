import type { AppServer, ServerEventName, ServerEventPayload } from "@/socket/events";

let io: AppServer | null = null;

export const setRealtimeServer = (server: AppServer | null) => {
  io = server;
};

export const userRoom = (userId: string) => `user:${userId}`;
export const conversationRoom = (conversationId: string) => `conversation:${conversationId}`;

export const emitToRoom = <E extends ServerEventName>(
  room: string,
  event: E,
  ...payload: ServerEventPayload<E>
) => {
  io?.to(room).emit(event, ...payload);
};

export const emitToUser = <E extends ServerEventName>(
  userId: string,
  event: E,
  ...payload: ServerEventPayload<E>
) => {
  io?.to(userRoom(userId)).emit(event, ...payload);
};

export const joinRoom = (userIds: string[], room: string) => {
  if (!io || userIds.length === 0) return;
  io.in(userIds.map(userRoom)).socketsJoin(room);
};

export const leaveRooms = (userId: string, rooms: string[]) => {
  if (!io || rooms.length === 0) return;
  io.in(userRoom(userId)).socketsLeave(rooms);
};

export const disconnectSessions = async (userId: string, sessionIds: string[]) => {
  if (!io || sessionIds.length === 0) return;
  const ids = new Set(sessionIds);
  const sockets = await io.in(userRoom(userId)).fetchSockets();
  for (const socket of sockets) {
    if (!socket.data.sessionId || !ids.has(socket.data.sessionId)) continue;
    socket.emit("session:revoked");
    socket.disconnect(true);
  }
};
