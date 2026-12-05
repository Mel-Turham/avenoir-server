import { gmailOauthEnabled, revokeGoogleToken } from "@/modules/integrations/google/google.client";
import { forgetContactPhotos } from "@/modules/mail/mail.contacts";
import { imapProvider } from "@/modules/mail/providers/imap/imap.provider";
import type { MailProvider } from "@/modules/mail/providers/provider";

export const gmailProvider: MailProvider = {
  ...imapProvider,
  name: "gmail",
  available: () => gmailOauthEnabled,
  disconnect: async (account) => {
    forgetContactPhotos(account.id);
    await imapProvider.disconnect(account);
    await revokeGoogleToken(account);
  },
};
