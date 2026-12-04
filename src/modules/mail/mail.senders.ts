import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/config/db";
import { mailAccounts, users, workspaceMembers } from "@/models";
import { withSenderLogo } from "@/modules/mail/mail.logos";
import type { MailSummary } from "@/modules/mail/mail.mapper";

const MAX_LOOKUP = 100;

const httpsUrl = (value: string | null) => {
  if (!value) return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
};

const emailOf = (message: MailSummary) => message.from?.email.trim().toLowerCase() || null;

const knownPhotos = async (userId: string, emails: string[]) => {
  const photos = new Map<string, string>();
  if (emails.length === 0) return photos;

  const owner = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { email: true, userAvatar: true },
  });
  const ownPhoto = httpsUrl(owner?.userAvatar ?? null);
  if (ownPhoto) {
    const accounts = await db
      .select({ email: mailAccounts.email })
      .from(mailAccounts)
      .where(eq(mailAccounts.userId, userId));
    for (const email of [owner?.email, ...accounts.map((a) => a.email)]) {
      if (email) photos.set(email.toLowerCase(), ownPhoto);
    }
  }

  const missing = emails.filter((email) => !photos.has(email));
  if (missing.length === 0) return photos;
  const sharedWorkspaces = db
    .select({ id: workspaceMembers.workspaceId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.userId, userId));
  const members = await db
    .selectDistinct({ email: users.email, avatar: users.userAvatar })
    .from(users)
    .innerJoin(workspaceMembers, eq(workspaceMembers.userId, users.id))
    .where(and(inArray(workspaceMembers.workspaceId, sharedWorkspaces), inArray(sql`lower(${users.email})`, missing)));
  for (const member of members) {
    const photo = httpsUrl(member.avatar);
    if (photo) photos.set(member.email.toLowerCase(), photo);
  }
  return photos;
};

export const decorateSenders = async <T extends MailSummary>(userId: string, messages: T[]) => {
  const emails = [...new Set(messages.map(emailOf).filter((e): e is string => Boolean(e)))].slice(0, MAX_LOOKUP);
  const photos = await knownPhotos(userId, emails);
  return messages.map((message) => {
    const decorated = withSenderLogo(message);
    const email = emailOf(message);
    const photo = email ? photos.get(email) : undefined;
    return photo ? { ...decorated, senderLogo: photo } : decorated;
  });
};

export const decorateSender = async <T extends MailSummary>(userId: string, message: T) => {
  const [decorated] = await decorateSenders(userId, [message]);
  return decorated ?? withSenderLogo(message);
};
