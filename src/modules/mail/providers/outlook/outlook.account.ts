import { eq } from "drizzle-orm";
import { db } from "@/config/db";
import { logger } from "@/lib/logger";
import { type MailAccount, mailAccounts } from "@/models";
import { markAccountFailed, REVOKED_MESSAGE } from "@/modules/mail/mail.account";
import {
  graphApi,
  OutlookApiError,
  OutlookAuthRevokedError,
} from "@/modules/mail/providers/outlook/outlook.client";
import type { GraphFolder } from "@/modules/mail/providers/outlook/outlook.types";

export const FORBIDDEN_MESSAGE = "Permissions Outlook insuffisantes. Reconnectez le compte.";

export const isOutlookForbidden = (err: unknown) =>
  err instanceof OutlookApiError && err.status === 403 && err.code === "ErrorAccessDenied";

export const recordOutlookFailure = async (account: MailAccount, err: unknown) => {
  if (err instanceof OutlookAuthRevokedError) {
    await markAccountFailed(account, "revoked", REVOKED_MESSAGE);
    return true;
  }
  if (isOutlookForbidden(err)) {
    await markAccountFailed(account, "error", FORBIDDEN_MESSAGE);
    return true;
  }
  return false;
};

export const reportOutlookFailure = async (account: MailAccount, err: unknown, message: string) => {
  if (await recordOutlookFailure(account, err)) return;
  logger.warn({ err: err instanceof Error ? err.message : err, accountId: account.id }, message);
};

export const rememberInboxId = async (account: MailAccount, inboxId: string | undefined) => {
  if (!inboxId || inboxId === account.inboxFolderId) return;
  account.inboxFolderId = inboxId;
  await db.update(mailAccounts).set({ inboxFolderId: inboxId }).where(eq(mailAccounts.id, account.id));
};

export const resolveInboxId = async (account: MailAccount) => {
  if (account.inboxFolderId) return account.inboxFolderId;
  const inbox = await graphApi<GraphFolder>(account, "/me/mailFolders/inbox", { query: { $select: "id" } });
  await rememberInboxId(account, inbox.id);
  return inbox.id;
};
