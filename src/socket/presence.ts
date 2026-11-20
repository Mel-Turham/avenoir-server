import { and, eq } from "drizzle-orm";
import { db } from "@/config/db";
import { HttpError } from "@/lib/http-error";
import { workspaceMembers } from "@/models";

const connections = new Map<string, number>();
const lastSeen = new Map<string, Date>();

export type Presence = {
  userId: string;
  online: boolean;
  lastSeenAt: Date | null;
};

export const workspaceRoom = (workspaceId: string) => `workspace:${workspaceId}`;

export const connectionCount = (userId: string) => connections.get(userId) ?? 0;

export const isOnline = (userId: string) => connectionCount(userId) > 0;

export const trackConnect = (userId: string) => {
  const count = connectionCount(userId) + 1;
  connections.set(userId, count);
  return count === 1;
};

export const trackDisconnect = (userId: string) => {
  const remaining = connectionCount(userId) - 1;
  if (remaining > 0) {
    connections.set(userId, remaining);
    return null;
  }
  connections.delete(userId);
  const at = new Date();
  lastSeen.set(userId, at);
  return at;
};

export const presenceOf = (userId: string): Presence => {
  const online = isOnline(userId);
  return { userId, online, lastSeenAt: online ? null : (lastSeen.get(userId) ?? null) };
};

export const userWorkspaceIds = async (userId: string) => {
  const rows = await db
    .select({ id: workspaceMembers.workspaceId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.userId, userId));
  return rows.map((r) => r.id);
};

export const workspacePresence = async (userId: string, workspaceId: string) => {
  const [membership] = await db
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
    .limit(1);
  if (!membership) throw new HttpError(404, "Espace introuvable");
  const members = await db
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.workspaceId, workspaceId));
  return members.map((m) => presenceOf(m.userId));
};
