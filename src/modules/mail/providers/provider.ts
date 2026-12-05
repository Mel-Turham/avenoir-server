import type { MailUpload } from "@/middlewares/upload-mail-files";
import type { MailAccount, MailProviderName } from "@/models";
import type {
  MailFolderView,
  MailMessageView,
  MailRealtimeMode,
  MailSummary,
} from "@/modules/mail/mail.mapper";
import type {
  DeleteMessageQuery,
  FoldersQuery,
  ForwardMessageInput,
  ListMessagesQuery,
  MessageQuery,
  ReplyMessageInput,
  SendMessageInput,
  UpdateMessageInput,
} from "@/modules/mail/mail.schema";

export type AttachmentDownload = {
  name: string;
  contentType: string;
  body: ReadableStream<Uint8Array>;
};

export type ReadOptions = MessageQuery & { trustedSenders?: ReadonlySet<string> };

export const allowsRemoteImages = (options: ReadOptions, sender: string | null | undefined) =>
  options.images || Boolean(sender && options.trustedSenders?.has(sender.trim().toLowerCase()));

export type MessagePage = { messages: MailSummary[]; nextCursor: string | null };

export type MailProvider = {
  readonly name: MailProviderName;
  available: () => boolean;
  realtime: () => MailRealtimeMode;
  listFolders: (account: MailAccount, query: FoldersQuery) => Promise<MailFolderView[]>;
  listMessages: (account: MailAccount, query: ListMessagesQuery) => Promise<MessagePage>;
  getMessage: (account: MailAccount, messageId: string, options: ReadOptions) => Promise<MailMessageView>;
  getThread: (account: MailAccount, messageId: string, options: ReadOptions) => Promise<MailMessageView[]>;
  updateMessage: (account: MailAccount, messageId: string, input: UpdateMessageInput) => Promise<MailSummary>;
  deleteMessage: (account: MailAccount, messageId: string, query: DeleteMessageQuery) => Promise<void>;
  downloadAttachment: (account: MailAccount, messageId: string, attachmentId: string) => Promise<AttachmentDownload>;
  sendMessage: (account: MailAccount, input: SendMessageInput, files: MailUpload[]) => Promise<void>;
  replyMessage: (account: MailAccount, messageId: string, input: ReplyMessageInput, files: MailUpload[]) => Promise<void>;
  forwardMessage: (
    account: MailAccount,
    messageId: string,
    input: ForwardMessageInput,
    files: MailUpload[],
  ) => Promise<void>;
  disconnect: (account: MailAccount) => Promise<void>;
  toHttpError: (account: MailAccount, err: unknown, notFound: string) => Promise<unknown>;
};
