import type { MailAccount, MailProviderName } from "@/models";
import type { MailBrand } from "@/modules/mail/mail.brands";
import type { ServerSettings } from "@/modules/mail/mail.servers";

export type MailAddress = { name: string | null; email: string };

export type MailSummary = {
  id: string;
  conversationId: string | null;
  folderId: string | null;
  subject: string;
  preview: string;
  from: MailAddress | null;
  to: MailAddress[];
  receivedAt: string | null;
  sentAt: string | null;
  isRead: boolean;
  isDraft: boolean;
  hasAttachments: boolean;
  flagged: boolean;
  importance: "low" | "normal" | "high";
  webLink: string | null;
};

export type MailAttachmentView = {
  id: string;
  name: string;
  contentType: string;
  size: number;
  isInline: boolean;
  kind: "file" | "item" | "reference";
};

export type MailFolderRole = "inbox" | "drafts" | "sent" | "deleted" | "junk" | "archive";

export type MailFolderView = {
  id: string;
  name: string;
  role: MailFolderRole | null;
  parentId: string | null;
  childCount: number;
  unreadCount: number;
  totalCount: number;
};

export type MailMessageView = MailSummary & {
  cc: MailAddress[];
  bcc: MailAddress[];
  replyTo: MailAddress[];
  body: { html: string; remoteImagesBlocked: boolean };
  attachments: MailAttachmentView[];
};

export type MailAccountView = {
  id: string;
  provider: MailProviderName;
  email: string;
  displayName: string | null;
  status: MailAccount["status"];
  lastError: string | null;
  realtime: MailRealtimeMode;
  brand: MailBrand;
  settings: MailAccountSettings | null;
  connectedAt: Date;
};

export type MailAccountSettings = {
  username: string;
  imap: ServerSettings;
  smtp: ServerSettings;
};

export type MailRealtimeMode = "webhook" | "polling" | "idle";

const ROLE_ORDER: MailFolderRole[] = ["inbox", "drafts", "sent", "archive", "junk", "deleted"];

export const sortMailFolders = (folders: MailFolderView[]) =>
  folders.sort((a, b) => {
    const ra = a.role ? ROLE_ORDER.indexOf(a.role) : ROLE_ORDER.length;
    const rb = b.role ? ROLE_ORDER.indexOf(b.role) : ROLE_ORDER.length;
    return ra - rb || a.name.localeCompare(b.name, "fr");
  });
