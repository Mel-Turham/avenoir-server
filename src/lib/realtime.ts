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
