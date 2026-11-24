import { logger } from "@/lib/logger";
import { disconnectSessions } from "@/lib/realtime";

const RETENTION_MS = 24 * 60 * 60 * 1000;
const revoked = new Map<string, number>();

const prune = (now: number) => {
  for (const [id, at] of revoked) {
    if (now - at < RETENTION_MS) return;
    revoked.delete(id);
  }
};

export const markSessionsRevoked = (userId: string, sessionIds: string[]) => {
  if (sessionIds.length === 0) return;
  const now = Date.now();
  prune(now);
  for (const id of sessionIds) {
    revoked.delete(id);
    revoked.set(id, now);
  }
  disconnectSessions(userId, sessionIds).catch((err) => {
    logger.error({ err }, "Déconnexion des sockets révoqués échouée");
  });
};

export const isSessionRevoked = (sessionId: string | undefined) =>
  sessionId !== undefined && revoked.has(sessionId);
