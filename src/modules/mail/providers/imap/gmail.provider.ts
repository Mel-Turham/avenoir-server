import { gmailOauthEnabled, revokeGoogleToken } from "@/modules/integrations/google/google.client";
import { imapProvider } from "@/modules/mail/providers/imap/imap.provider";
import type { MailProvider } from "@/modules/mail/providers/provider";

export const gmailProvider: MailProvider = {
  ...imapProvider,
  name: "gmail",
  available: () => gmailOauthEnabled,
  disconnect: async (account) => {
    await imapProvider.disconnect(account);
    await revokeGoogleToken(account);
  },
};
