import { emitToUser } from "@/lib/realtime";
import type { MailAccount } from "@/models";
import { withSenderLogo } from "@/modules/mail/mail.logos";
import type { MailSummary } from "@/modules/mail/mail.mapper";

export const emitMailReceived = (account: MailAccount, message: MailSummary) => {
  emitToUser(account.userId, "mail:received", { accountId: account.id, message: withSenderLogo(message) });
};

export const emitMailChanged = (account: MailAccount, ids: string[], removed: string[]) => {
  if (ids.length === 0 && removed.length === 0) return;
  emitToUser(account.userId, "mail:changed", { accountId: account.id, ids, removed });
};
