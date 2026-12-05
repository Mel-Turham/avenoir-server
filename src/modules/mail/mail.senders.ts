import { eq } from "drizzle-orm";
import { db } from "@/config/db";
import { mailAccounts, users } from "@/models";
import { contactPhotos } from "@/modules/mail/mail.contacts";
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

  const [owner, accounts] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, userId), columns: { email: true, userAvatar: true } }),
    db.select().from(mailAccounts).where(eq(mailAccounts.userId, userId)),
  ]);
  const ownPhoto = httpsUrl(owner?.userAvatar ?? null);
  if (ownPhoto) {
    for (const email of [owner?.email, ...accounts.map((a) => a.email)]) {
      if (email) photos.set(email.toLowerCase(), ownPhoto);
    }
  }

  if (emails.every((email) => photos.has(email))) return photos;
  const contacts = await contactPhotos(accounts);
  for (const email of emails) {
    const photo = contacts.get(email);
    if (photo && !photos.has(email)) photos.set(email, photo);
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
