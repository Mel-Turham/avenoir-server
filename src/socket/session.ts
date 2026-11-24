import { isSessionRevoked } from "@/lib/session-revocation";
import type { AppSocket } from "@/socket/events";
import { sessionIdOf, verifyAccessToken } from "@/utils";

const extractToken = (raw: unknown) => {
  if (typeof raw !== "string") return null;
  const token = raw.trim().replace(/^Bearer\s+/i, "");
  return token.length > 0 && token.length <= 4096 ? token : null;
};

export const authenticate = async (raw: unknown) => {
  const token = extractToken(raw);
  if (!token) return null;
  try {
    const payload = await verifyAccessToken(token);
    if (typeof payload.sub !== "string" || !payload.sub || typeof payload.exp !== "number") {
      return null;
    }
    const sessionId = sessionIdOf(payload);
    if (isSessionRevoked(sessionId)) return null;
    return { userId: payload.sub, sessionId, expiresAt: payload.exp * 1000 };
  } catch {
    return null;
  }
};

export const scheduleExpiry = (socket: AppSocket) => {
  clearTimeout(socket.data.expiryTimer);
  const delay = Math.max(socket.data.expiresAt - Date.now(), 0);
  socket.data.expiryTimer = setTimeout(() => {
    socket.emit("session:expired");
    socket.disconnect(true);
  }, Math.min(delay, 2_147_483_647));
};
