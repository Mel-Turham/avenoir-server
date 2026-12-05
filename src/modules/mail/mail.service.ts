import { eq } from "drizzle-orm";
import { db } from "@/config/db";
import { HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import type { MailUpload } from "@/middlewares/upload-mail-files";
import { type MailAccount, mailAccounts } from "@/models";
import {
  findMailAccount,
  listMailAccounts,
  NOT_CONNECTED,
  REVOKED_MESSAGE,
} from "@/modules/mail/mail.account";
import { brandOf } from "@/modules/mail/mail.brands";
import { decorateSender, decorateSenders } from "@/modules/mail/mail.senders";
import { normalizeSender, trustedSendersOf } from "@/modules/mail/mail.trusted";
import type { MailAccountSettings, MailAccountView, MailMessageView } from "@/modules/mail/mail.mapper";
import {
  type DeleteMessageQuery,
  type FoldersQuery,
  type ForwardMessageInput,
  type CreateAccountInput,
  type ListMessagesQuery,
  MAX_MAIL_ACCOUNTS,
  type MessageQuery,
  type ReplyMessageInput,
  type SendMessageInput,
  type UpdateAccountInput,
  type UpdateMessageInput,
} from "@/modules/mail/mail.schema";
import { findProvider, mailProvidersAvailability, providerFor } from "@/modules/mail/providers";
import { createImapAccount, updateImapAccount } from "@/modules/mail/providers/imap/imap.account";
import type { MailProvider } from "@/modules/mail/providers/provider";

const MESSAGE_NOT_FOUND = "Mail introuvable.";
const FOLDER_NOT_FOUND = "Dossier introuvable.";
const ATTACHMENT_NOT_FOUND = "Pièce jointe introuvable.";

const withAccount = async <T>(
  userId: string,
  accountId: string,
  notFound: string,
  run: (provider: MailProvider, account: MailAccount) => Promise<T>,
): Promise<T> => {
  const account = await findMailAccount(userId, accountId);
  if (!account) throw new HttpError(404, NOT_CONNECTED);
  if (account.status === "revoked") throw new HttpError(409, account.lastError ?? REVOKED_MESSAGE);
  const provider = providerFor(account.provider);
  try {
    return await run(provider, account);
  } catch (err) {
    throw await provider.toHttpError(account, err, notFound);
  }
};

const settingsOf = (account: MailAccount): MailAccountSettings | null => {
  if (
    account.provider !== "imap" ||
    !account.username ||
    !account.imapHost ||
    !account.imapPort ||
    !account.imapSecurity ||
    !account.smtpHost ||
    !account.smtpPort ||
    !account.smtpSecurity
  ) {
    return null;
  }
  return {
    username: account.username,
    imap: { host: account.imapHost, port: account.imapPort, security: account.imapSecurity },
    smtp: { host: account.smtpHost, port: account.smtpPort, security: account.smtpSecurity },
  };
};

export const toAccountView = (account: MailAccount): MailAccountView => ({
  id: account.id,
  provider: account.provider,
  email: account.email,
  displayName: account.displayName,
  status: account.status,
  lastError: account.lastError,
  realtime: findProvider(account.provider)?.realtime() ?? "polling",
  brand: brandOf(account),
  settings: settingsOf(account),
  connectedAt: account.createdAt,
});

export const listAccountsService = async (userId: string) => {
  const accounts = await listMailAccounts(userId);
  return {
    accounts: accounts.map(toAccountView),
    maxAccounts: MAX_MAIL_ACCOUNTS,
    providers: mailProvidersAvailability(),
  };
};

export const createAccountService = async (userId: string, input: CreateAccountInput) => ({
  account: toAccountView(await createImapAccount(userId, input)),
});

export const updateAccountService = async (userId: string, accountId: string, input: UpdateAccountInput) => ({
  account: toAccountView(await updateImapAccount(userId, accountId, input)),
});

export const deleteAccountService = async (userId: string, accountId: string) => {
  const account = await findMailAccount(userId, accountId);
  if (!account) throw new HttpError(404, NOT_CONNECTED);
  await findProvider(account.provider)
    ?.disconnect(account)
    .catch((err) => logger.warn({ err: err instanceof Error ? err.message : err }, "Déconnexion du compte mail incomplète"));
  await db.delete(mailAccounts).where(eq(mailAccounts.id, account.id));
};

export const listFoldersService = (userId: string, accountId: string, query: FoldersQuery) =>
  withAccount(userId, accountId, FOLDER_NOT_FOUND, async (provider, account) => ({
    folders: await provider.listFolders(account, query),
  }));

export const listMessagesService = (userId: string, accountId: string, query: ListMessagesQuery) =>
  withAccount(userId, accountId, FOLDER_NOT_FOUND, async (provider, account) => {
    const page = await provider.listMessages(account, query);
    return { ...page, messages: await decorateSenders(userId, page.messages) };
  });

const withTrust = <T extends MailMessageView>(trusted: ReadonlySet<string>, message: T) => ({
  ...message,
  senderTrusted: Boolean(message.from && trusted.has(normalizeSender(message.from.email))),
});

export const getMessageService = (userId: string, accountId: string, messageId: string, query: MessageQuery) =>
  withAccount(userId, accountId, MESSAGE_NOT_FOUND, async (provider, account) => {
    const trustedSenders = await trustedSendersOf(userId);
    const message = await provider.getMessage(account, messageId, { ...query, trustedSenders });
    return { message: withTrust(trustedSenders, await decorateSender(userId, message)) };
  });

export const getThreadService = (userId: string, accountId: string, messageId: string, query: MessageQuery) =>
  withAccount(userId, accountId, MESSAGE_NOT_FOUND, async (provider, account) => {
    const trustedSenders = await trustedSendersOf(userId);
    const messages = await provider.getThread(account, messageId, { ...query, trustedSenders });
    return { messages: (await decorateSenders(userId, messages)).map((m) => withTrust(trustedSenders, m)) };
  });

export const updateMessageService = (
  userId: string,
  accountId: string,
  messageId: string,
  input: UpdateMessageInput,
) =>
  withAccount(userId, accountId, MESSAGE_NOT_FOUND, async (provider, account) => ({
    message: await decorateSender(userId, await provider.updateMessage(account, messageId, input)),
  }));

export const deleteMessageService = (
  userId: string,
  accountId: string,
  messageId: string,
  query: DeleteMessageQuery,
) => withAccount(userId, accountId, MESSAGE_NOT_FOUND, (provider, account) => provider.deleteMessage(account, messageId, query));

export const downloadAttachmentService = (
  userId: string,
  accountId: string,
  messageId: string,
  attachmentId: string,
) =>
  withAccount(userId, accountId, ATTACHMENT_NOT_FOUND, (provider, account) =>
    provider.downloadAttachment(account, messageId, attachmentId),
  );

export const sendMessageService = (userId: string, accountId: string, input: SendMessageInput, files: MailUpload[]) =>
  withAccount(userId, accountId, MESSAGE_NOT_FOUND, async (provider, account) => {
    await provider.sendMessage(account, input, files);
    return { sent: true as const };
  });

export const replyMessageService = (
  userId: string,
  accountId: string,
  messageId: string,
  input: ReplyMessageInput,
  files: MailUpload[],
) =>
  withAccount(userId, accountId, MESSAGE_NOT_FOUND, async (provider, account) => {
    await provider.replyMessage(account, messageId, input, files);
    return { sent: true as const };
  });

export const forwardMessageService = (
  userId: string,
  accountId: string,
  messageId: string,
  input: ForwardMessageInput,
  files: MailUpload[],
) =>
  withAccount(userId, accountId, MESSAGE_NOT_FOUND, async (provider, account) => {
    await provider.forwardMessage(account, messageId, input, files);
    return { sent: true as const };
  });
