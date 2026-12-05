import { emitToUser } from "@/lib/realtime";
import type { MailAccount } from "@/models";
import { logger } from "@/lib/logger";
import { withSenderLogo } from "@/modules/mail/mail.logos";
import { decorateSender } from "@/modules/mail/mail.senders";
import type { MailSummary } from "@/modules/mail/mail.mapper";

export const emitMailReceived = (account: MailAccount, message: MailSummary) => {
  decorateSender(account.userId, message)
    .catch((err) => {
      logger.warn({ err: err instanceof Error ? err.message : err }, "Photo de l'expéditeur introuvable");
      return withSenderLogo(message);
    })
    .then((decorated) => emitToUser(account.userId, "mail:received", { accountId: account.id, message: decorated }));
};

export const emitMailChanged = (account: MailAccount, ids: string[], removed: string[]) => {
  if (ids.length === 0 && removed.length === 0) return;
  emitToUser(account.userId, "mail:changed", { accountId: account.id, ids, removed });
};
