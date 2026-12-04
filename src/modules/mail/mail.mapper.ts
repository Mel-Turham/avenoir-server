export type GraphEmailAddress = { name?: string | null; address?: string | null };
export type GraphRecipient = { emailAddress?: GraphEmailAddress | null };

export type GraphMessage = {
  id: string;
  conversationId?: string | null;
  subject?: string | null;
  bodyPreview?: string | null;
  body?: { contentType?: string | null; content?: string | null } | null;
  from?: GraphRecipient | null;
  toRecipients?: GraphRecipient[] | null;
  ccRecipients?: GraphRecipient[] | null;
  bccRecipients?: GraphRecipient[] | null;
  replyTo?: GraphRecipient[] | null;
  receivedDateTime?: string | null;
  sentDateTime?: string | null;
  isRead?: boolean | null;
  isDraft?: boolean | null;
  hasAttachments?: boolean | null;
  flag?: { flagStatus?: string | null } | null;
  importance?: string | null;
  webLink?: string | null;
  parentFolderId?: string | null;
  "@removed"?: { reason?: string };
};

export type GraphAttachment = {
  "@odata.type"?: string;
  id: string;
  name?: string | null;
  contentType?: string | null;
  size?: number | null;
  isInline?: boolean | null;
  contentId?: string | null;
  contentBytes?: string | null;
};

export type GraphFolder = {
  id: string;
  displayName?: string | null;
  parentFolderId?: string | null;
  childFolderCount?: number | null;
  unreadItemCount?: number | null;
  totalItemCount?: number | null;
};

export type GraphPage<T> = {
  value?: T[];
  "@odata.nextLink"?: string;
  "@odata.deltaLink"?: string;
};

export const SUMMARY_FIELDS = [
  "id",
  "conversationId",
  "subject",
  "bodyPreview",
  "from",
  "toRecipients",
  "receivedDateTime",
  "sentDateTime",
  "isRead",
  "isDraft",
  "hasAttachments",
  "flag",
  "importance",
  "webLink",
  "parentFolderId",
].join(",");

export const DETAIL_FIELDS = [SUMMARY_FIELDS, "body", "ccRecipients", "bccRecipients", "replyTo"].join(",");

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

const OUTLOOK_HOSTS = /^(?:outlook\.office365\.com|outlook\.office\.com|outlook\.live\.com)$/;

const safeWebLink = (value: string | null | undefined) => {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && OUTLOOK_HOSTS.test(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
};

export const toAddress = (recipient: GraphRecipient | null | undefined): MailAddress | null => {
  const email = recipient?.emailAddress?.address?.trim();
  if (!email) return null;
  const name = recipient?.emailAddress?.name?.trim();
  return { name: name && name !== email ? name : null, email };
};

export const toAddresses = (recipients: GraphRecipient[] | null | undefined) =>
  (recipients ?? []).flatMap((r) => {
    const address = toAddress(r);
    return address ? [address] : [];
  });

const IMPORTANCE = new Set(["low", "normal", "high"]);

export const toMailSummary = (message: GraphMessage): MailSummary => ({
  id: message.id,
  conversationId: message.conversationId ?? null,
  folderId: message.parentFolderId ?? null,
  subject: message.subject?.trim() || "(Sans objet)",
  preview: message.bodyPreview?.trim() ?? "",
  from: toAddress(message.from),
  to: toAddresses(message.toRecipients),
  receivedAt: message.receivedDateTime ?? null,
  sentAt: message.sentDateTime ?? null,
  isRead: message.isRead === true,
  isDraft: message.isDraft === true,
  hasAttachments: message.hasAttachments === true,
  flagged: message.flag?.flagStatus === "flagged",
  importance: message.importance && IMPORTANCE.has(message.importance)
    ? (message.importance as MailSummary["importance"])
    : "normal",
  webLink: safeWebLink(message.webLink),
});

const attachmentKind = (type: string | undefined): MailAttachmentView["kind"] => {
  if (type === "#microsoft.graph.itemAttachment") return "item";
  if (type === "#microsoft.graph.referenceAttachment") return "reference";
  return "file";
};

export const toAttachmentView = (attachment: GraphAttachment): MailAttachmentView => ({
  id: attachment.id,
  name: attachment.name?.trim() || "pièce jointe",
  contentType: attachment.contentType ?? "application/octet-stream",
  size: attachment.size ?? 0,
  isInline: attachment.isInline === true,
  kind: attachmentKind(attachment["@odata.type"]),
});

export const toFolderView = (folder: GraphFolder, role: MailFolderRole | null): MailFolderView => ({
  id: folder.id,
  name: folder.displayName?.trim() || "Dossier",
  role,
  parentId: folder.parentFolderId ?? null,
  childCount: folder.childFolderCount ?? 0,
  unreadCount: folder.unreadItemCount ?? 0,
  totalCount: folder.totalItemCount ?? 0,
});
