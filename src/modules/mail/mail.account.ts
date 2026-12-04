import { and, asc, count, eq } from "drizzle-orm";
import { db } from "@/config/db";
import { type MailAccount, mailAccounts } from "@/models";

export const NOT_CONNECTED = "Compte mail introuvable.";
export const REVOKED_MESSAGE = "L'accès à ce compte mail a été révoqué. Reconnectez-le.";

export const findMailAccount = (userId: string, accountId: string) =>
  db.query.mailAccounts.findFirst({
    where: and(eq(mailAccounts.id, accountId), eq(mailAccounts.userId, userId)),
  });

export const listMailAccounts = (userId: string) =>
  db.select().from(mailAccounts).where(eq(mailAccounts.userId, userId)).orderBy(asc(mailAccounts.createdAt));

export const countMailAccounts = async (userId: string) => {
  const [row] = await db.select({ value: count() }).from(mailAccounts).where(eq(mailAccounts.userId, userId));
  return row?.value ?? 0;
};

export const markAccountFailed = async (
  account: MailAccount,
  status: "revoked" | "error",
  message: string,
) => {
  account.status = status;
  account.lastError = message;
  await db.update(mailAccounts).set({ status, lastError: message }).where(eq(mailAccounts.id, account.id));
};
