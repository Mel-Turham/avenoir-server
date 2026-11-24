import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { db } from "@/config/db";
import { HttpError } from "@/lib/http-error";
import { pageMeta, pageOffset, type PaginationQuery } from "@/lib/pagination";
import { markSessionsRevoked } from "@/lib/session-revocation";
import { sessions } from "@/models";
import { revokeUserSessions } from "@/modules/auth/auth.service";
import { toPublicSession } from "@/modules/sessions/sessions.mapper";

const activeSessions = (userId: string) =>
  and(
    eq(sessions.userId, userId),
    isNull(sessions.revokedAt),
    gt(sessions.expiresAt, new Date()),
  );

export const listSessionsService = async (
  userId: string,
  currentSessionId: string | undefined,
  page: PaginationQuery,
) => {
  const where = activeSessions(userId);
  const isCurrent = currentSessionId
    ? sql`${sessions.id} = ${currentSessionId}`
    : sql`false`;
  const [rows, total] = await Promise.all([
    db
      .select()
      .from(sessions)
      .where(where)
      .orderBy(desc(isCurrent), desc(sessions.createdAt), desc(sessions.id))
      .limit(page.limit)
      .offset(pageOffset(page)),
    db.$count(sessions, where),
  ]);
  return {
    sessions: rows.map((row) => toPublicSession(row, currentSessionId)),
    pagination: pageMeta(page, total),
  };
};

export const revokeSessionService = async (
  userId: string,
  currentSessionId: string | undefined,
  sessionId: string,
) => {
  if (sessionId === currentSessionId) {
    throw new HttpError(
      400,
      "Impossible de révoquer la session en cours : utilisez la déconnexion.",
    );
  }
  const [revoked] = await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.id, sessionId), activeSessions(userId)))
    .returning({ id: sessions.id });
  if (!revoked) throw new HttpError(404, "Session introuvable");
  markSessionsRevoked(userId, [revoked.id]);
};

export const revokeOtherSessionsService = async (
  userId: string,
  currentSessionId: string | undefined,
) => {
  if (!currentSessionId) {
    throw new HttpError(401, "Session invalide ou expirée");
  }
  const ids = await revokeUserSessions(db, userId, currentSessionId);
  markSessionsRevoked(userId, ids);
  return { revoked: ids.length };
};
