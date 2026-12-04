import type { FetchMessageObject, FetchQueryObject, MessageAddressObject, MessageStructureObject } from "imapflow";
import type { MailAddress, MailSummary } from "@/modules/mail/mail.mapper";
import { encodeFolderId, encodeMessageId } from "@/modules/mail/providers/imap/imap.ids";

export const PREVIEW_BYTES = 600;
const PREVIEW_LENGTH = 200;

export const SUMMARY_QUERY: FetchQueryObject = {
  uid: true,
  flags: true,
  envelope: true,
  bodyStructure: true,
  internalDate: true,
  size: true,
  headers: ["importance", "x-priority"],
};

export const toAddress = (value: MessageAddressObject | undefined): MailAddress | null => {
  const email = value?.address?.trim();
  if (!email) return null;
  const name = value?.name?.trim();
  return { name: name && name !== email ? name : null, email };
};

export const toAddresses = (values: MessageAddressObject[] | undefined) =>
  (values ?? []).flatMap((v) => {
    const address = toAddress(v);
    return address ? [address] : [];
  });

const toIso = (value: Date | string | undefined) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const isAttachmentNode = (node: MessageStructureObject, parentType: string) => {
  if (node.childNodes?.length) return false;
  const disposition = node.disposition?.toLowerCase();
  const type = node.type.toLowerCase();
  if (disposition === "attachment") return true;
  if (disposition === "inline") return parentType !== "multipart/related" && !type.startsWith("text/");
  const named = Boolean(node.dispositionParameters?.filename ?? node.parameters?.name);
  return named && !type.startsWith("text/") && !type.startsWith("multipart/");
};

export const hasAttachment = (node: MessageStructureObject | undefined, parentType = ""): boolean =>
  Boolean(
    node &&
      (isAttachmentNode(node, parentType) ||
        node.childNodes?.some((child) => hasAttachment(child, node.type.toLowerCase()))),
  );

export type TextPart = { part: string; html: boolean; encoding: string; charset: string };

export const findTextPart = (node: MessageStructureObject | undefined): TextPart | null => {
  if (!node) return null;
  const candidates: TextPart[] = [];
  const walk = (current: MessageStructureObject) => {
    if (current.childNodes?.length) {
      for (const child of current.childNodes) walk(child);
      return;
    }
    const type = current.type.toLowerCase();
    if ((type === "text/plain" || type === "text/html") && current.disposition?.toLowerCase() !== "attachment") {
      candidates.push({
        part: current.part ?? "1",
        html: type === "text/html",
        encoding: (current.encoding ?? "7bit").toLowerCase(),
        charset: current.parameters?.charset ?? "utf-8",
      });
    }
  };
  walk(node);
  return candidates.find((c) => !c.html) ?? candidates[0] ?? null;
};

const decodeQuotedPrintable = (raw: Buffer) => {
  const text = raw.toString("latin1").replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const hex = text.slice(i + 1, i + 3);
    if (text[i] === "=" && /^[0-9a-f]{2}$/i.test(hex)) {
      bytes.push(Number.parseInt(hex, 16));
      i += 2;
    } else {
      bytes.push(text.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(bytes);
};

const decodeBase64 = (raw: Buffer) => {
  const clean = raw.toString("latin1").replace(/[^a-z0-9+/=]/gi, "");
  return Buffer.from(clean.slice(0, clean.length - (clean.length % 4)), "base64");
};

type DecoderLabel = ConstructorParameters<typeof TextDecoder>[0];

const decodeCharset = (bytes: Buffer, charset: string) => {
  try {
    return new TextDecoder(charset.toLowerCase() as DecoderLabel, { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const stripHtml = (html: string) =>
  html
    .replace(/<(style|script|head)[^>]*>[\s\S]*?(<\/\1>|$)/gi, " ")
    .replace(/<[^>]*>?/g, " ")
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (entity, code: string) => {
      if (code.startsWith("#x")) return String.fromCodePoint(Number.parseInt(code.slice(2), 16) || 32);
      if (code.startsWith("#")) return String.fromCodePoint(Number(code.slice(1)) || 32);
      return ENTITIES[code.toLowerCase()] ?? entity;
    });

export const decodePreview = (raw: Buffer, part: TextPart) => {
  const bytes =
    part.encoding === "base64" ? decodeBase64(raw) : part.encoding === "quoted-printable" ? decodeQuotedPrintable(raw) : raw;
  const text = decodeCharset(bytes, part.charset).replace(/�+$/, "");
  return (part.html ? stripHtml(text) : text).replace(/\s+/g, " ").trim().slice(0, PREVIEW_LENGTH);
};

const importanceOf = (headers: Buffer | undefined): MailSummary["importance"] => {
  if (!headers) return "normal";
  const text = headers.toString("latin1").toLowerCase();
  const importance = /^importance:\s*(\w+)/m.exec(text)?.[1];
  if (importance === "high" || importance === "low") return importance;
  const priority = /^x-priority:\s*(\d)/m.exec(text)?.[1];
  if (priority === "1" || priority === "2") return "high";
  if (priority === "4" || priority === "5") return "low";
  return "normal";
};

export const toImapSummary = (
  message: FetchMessageObject,
  path: string,
  uidValidity: bigint,
  preview = "",
): MailSummary => {
  const flags = message.flags ?? new Set<string>();
  return {
    id: encodeMessageId({ path, uidValidity: String(uidValidity), uid: message.uid }),
    conversationId: null,
    folderId: encodeFolderId(path),
    subject: message.envelope?.subject?.trim() || "(Sans objet)",
    preview,
    from: toAddress(message.envelope?.from?.[0]),
    to: toAddresses(message.envelope?.to),
    receivedAt: toIso(message.internalDate),
    sentAt: toIso(message.envelope?.date),
    isRead: flags.has("\\Seen"),
    isDraft: flags.has("\\Draft"),
    hasAttachments: hasAttachment(message.bodyStructure),
    flagged: flags.has("\\Flagged"),
    importance: importanceOf(message.headers),
    webLink: null,
  };
};
