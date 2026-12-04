import type { AddressObject, Attachment, ParsedMail } from "mailparser";
import MailComposer from "nodemailer/lib/mail-composer";
import type Mail from "nodemailer/lib/mailer";
import type { MailUpload } from "@/middlewares/upload-mail-files";
import type { MailAccount } from "@/models";
import { sanitizeOutgoingHtml, textToHtml } from "@/modules/mail/mail.sanitize";
import type {
  ForwardMessageInput,
  RecipientInput,
  ReplyMessageInput,
  SendMessageInput,
} from "@/modules/mail/mail.schema";

export type ComposedMail = Mail.Options;

type Address = { name: string; address: string };

const fromOf = (account: MailAccount): Address => ({ name: account.displayName ?? "", address: account.email });

const toNodemailer = (list: RecipientInput[]): Address[] => list.map((r) => ({ name: r.name ?? "", address: r.email }));

const addressesOf = (value: AddressObject | AddressObject[] | undefined): Address[] =>
  (Array.isArray(value) ? value : value ? [value] : []).flatMap((group) =>
    group.value.flatMap((entry) => (entry.address ? [{ name: entry.name ?? "", address: entry.address }] : [])),
  );

const uniqueAddresses = (list: Address[], exclude: Set<string>) => {
  const seen = new Set(exclude);
  return list.filter((entry) => {
    const key = entry.address.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const uploads = (files: MailUpload[]): Mail.Attachment[] =>
  files.map((file) => ({ filename: file.name, content: file.buffer, contentType: file.contentType }));

const userHtml = (body: string, bodyType: "html" | "text") =>
  bodyType === "html" ? sanitizeOutgoingHtml(body) : textToHtml(body);

const escapeText = (value: string) => textToHtml(value);

const formatAddress = (entry: Address) => (entry.name ? `${entry.name} <${entry.address}>` : entry.address);

const formatDate = (date: Date | undefined, timeZone: string) => {
  if (!date) return "";
  try {
    return new Intl.DateTimeFormat("fr-FR", { dateStyle: "full", timeStyle: "short", timeZone }).format(date);
  } catch {
    return date.toISOString();
  }
};

const originalHtml = (parsed: ParsedMail) =>
  sanitizeOutgoingHtml(parsed.html || parsed.textAsHtml || textToHtml(parsed.text ?? ""));

const inlineAttachments = (parsed: ParsedMail): Mail.Attachment[] =>
  parsed.attachments.filter((a) => a.cid && a.contentDisposition === "inline").map(toMailAttachment);

const toMailAttachment = (attachment: Attachment): Mail.Attachment => ({
  filename: attachment.filename ?? "piece-jointe",
  content: attachment.content,
  contentType: attachment.contentType,
  ...(attachment.cid ? { cid: attachment.cid } : {}),
  contentDisposition: attachment.contentDisposition === "inline" ? "inline" : "attachment",
});

const prefixed = (subject: string | undefined, prefix: string, pattern: RegExp) => {
  const value = subject?.trim() ?? "";
  return pattern.test(value) ? value : `${prefix} ${value}`.trim();
};

export const composeNew = (account: MailAccount, input: SendMessageInput, files: MailUpload[]): ComposedMail => ({
  from: fromOf(account),
  to: toNodemailer(input.to),
  cc: toNodemailer(input.cc),
  bcc: toNodemailer(input.bcc),
  subject: input.subject,
  priority: input.importance,
  ...(input.bodyType === "html" ? { html: sanitizeOutgoingHtml(input.body) } : { text: input.body }),
  attachments: uploads(files),
});

export const composeReply = (
  account: MailAccount,
  parsed: ParsedMail,
  input: ReplyMessageInput,
  files: MailUpload[],
  timeZone: string,
): ComposedMail => {
  const self = account.email.toLowerCase();
  const sender = addressesOf(parsed.from);
  const fromSelf = sender.some((s) => s.address.toLowerCase() === self);
  const replyTo = addressesOf(parsed.replyTo);
  const to = uniqueAddresses(
    fromSelf ? addressesOf(parsed.to) : replyTo.length > 0 ? replyTo : sender,
    new Set(fromSelf ? [] : [self]),
  );
  const toKeys = new Set([self, ...to.map((t) => t.address.toLowerCase())]);
  const cc = uniqueAddresses(
    [...(input.replyAll ? [...addressesOf(parsed.to), ...addressesOf(parsed.cc)] : []), ...toNodemailer(input.cc)],
    toKeys,
  );
  const references = [
    ...(Array.isArray(parsed.references) ? parsed.references : parsed.references ? [parsed.references] : []),
    ...(parsed.messageId ? [parsed.messageId] : []),
  ];
  const header = `Le ${formatDate(parsed.date, timeZone)}, ${sender[0] ? formatAddress(sender[0]) : "l'expéditeur"} a écrit :`;
  return {
    from: fromOf(account),
    to,
    cc,
    bcc: toNodemailer(input.bcc),
    subject: prefixed(parsed.subject, "Re:", /^re\s*:/i),
    ...(parsed.messageId ? { inReplyTo: parsed.messageId } : {}),
    ...(references.length > 0 ? { references } : {}),
    html: [
      `<div>${userHtml(input.body, input.bodyType)}</div>`,
      `<div>${escapeText(header)}</div>`,
      `<blockquote type="cite" style="margin:0 0 0 .8ex;border-left:2px solid #ccc;padding-left:1ex">${originalHtml(parsed)}</blockquote>`,
    ].join("<br>"),
    attachments: [...inlineAttachments(parsed), ...uploads(files)],
  };
};

export const composeForward = (
  account: MailAccount,
  parsed: ParsedMail,
  input: ForwardMessageInput,
  files: MailUpload[],
  timeZone: string,
): ComposedMail => {
  const header = [
    "---------- Message transféré ----------",
    `De : ${addressesOf(parsed.from).map(formatAddress).join(", ")}`,
    `Date : ${formatDate(parsed.date, timeZone)}`,
    `Objet : ${parsed.subject ?? ""}`,
    `À : ${addressesOf(parsed.to).map(formatAddress).join(", ")}`,
  ]
    .map(escapeText)
    .join("<br>");
  return {
    from: fromOf(account),
    to: toNodemailer(input.to),
    cc: toNodemailer(input.cc),
    bcc: toNodemailer(input.bcc),
    subject: prefixed(parsed.subject, "Fwd:", /^(?:fwd?|tr)\s*:/i),
    html: [`<div>${userHtml(input.body, input.bodyType)}</div>`, `<div>${header}</div>`, originalHtml(parsed)].join(
      "<br>",
    ),
    attachments: [...parsed.attachments.map(toMailAttachment), ...uploads(files)],
  };
};

export const buildMessage = async (mail: ComposedMail, keepBcc: boolean) => {
  const node = new MailComposer(mail).compile();
  node.keepBcc = keepBcc;
  const envelope = node.getEnvelope();
  const raw = await node.build();
  return { raw, envelope };
};

export const composedSize = (mail: ComposedMail) =>
  (mail.attachments ?? []).reduce((total, attachment) => {
    const content = attachment.content;
    return total + (Buffer.isBuffer(content) ? content.length : typeof content === "string" ? content.length : 0);
  }, 0);
