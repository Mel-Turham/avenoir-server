import { HttpError } from "@/lib/http-error";
import type { MailProviderName } from "@/models";
import { gmailProvider } from "@/modules/mail/providers/imap/gmail.provider";
import { imapProvider } from "@/modules/mail/providers/imap/imap.provider";
import { outlookProvider } from "@/modules/mail/providers/outlook/outlook.provider";
import type { MailProvider } from "@/modules/mail/providers/provider";

const PROVIDERS: Partial<Record<MailProviderName, MailProvider>> = {
  outlook: outlookProvider,
  imap: imapProvider,
  gmail: gmailProvider,
};

export const findProvider = (name: MailProviderName) => PROVIDERS[name];

export const providerFor = (name: MailProviderName) => {
  const provider = PROVIDERS[name];
  if (!provider?.available()) {
    throw new HttpError(503, "Ce type de compte mail n'est pas disponible sur le serveur.");
  }
  return provider;
};

export const mailProvidersAvailability = (): Record<MailProviderName, { available: boolean }> => ({
  outlook: { available: PROVIDERS.outlook?.available() ?? false },
  gmail: { available: PROVIDERS.gmail?.available() ?? false },
  imap: { available: PROVIDERS.imap?.available() ?? false },
});
