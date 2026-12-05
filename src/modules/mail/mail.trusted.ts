import { and, asc, count, eq } from "drizzle-orm";
import { db } from "@/config/db";
import { HttpError } from "@/lib/http-error";
import { mailTrustedSenders } from "@/models";

export const MAX_TRUSTED_SENDERS = 1_000;

export const normalizeSender = (email: string) => email.trim().toLowerCase();

export const trustedSendersOf = async (userId: string) => {
  const rows = await db
    .select({ email: mailTrustedSenders.email })
    .from(mailTrustedSenders)
    .where(eq(mailTrustedSenders.userId, userId));
  return new Set(rows.map((r) => r.email));
};

export const listTrustedSendersService = async (userId: string) => ({
  senders: await db
    .select({ email: mailTrustedSenders.email, createdAt: mailTrustedSenders.createdAt })
    .from(mailTrustedSenders)
    .where(eq(mailTrustedSenders.userId, userId))
    .orderBy(asc(mailTrustedSenders.email)),
});

export const trustSenderService = async (userId: string, email: string) => {
  const sender = normalizeSender(email);
  const [row] = await db
    .select({ total: count() })
    .from(mailTrustedSenders)
    .where(eq(mailTrustedSenders.userId, userId));
  if ((row?.total ?? 0) >= MAX_TRUSTED_SENDERS) {
    const known = await db.query.mailTrustedSenders.findFirst({
      where: and(eq(mailTrustedSenders.userId, userId), eq(mailTrustedSenders.email, sender)),
    });
    if (!known) throw new HttpError(422, `Vous ne pouvez pas avoir plus de ${MAX_TRUSTED_SENDERS} expéditeurs de confiance.`);
  }
  await db.insert(mailTrustedSenders).values({ userId, email: sender }).onConflictDoNothing();
  return { email: sender, trusted: true };
};

export const untrustSenderService = async (userId: string, email: string) => {
  await db
    .delete(mailTrustedSenders)
    .where(and(eq(mailTrustedSenders.userId, userId), eq(mailTrustedSenders.email, normalizeSender(email))));
};
