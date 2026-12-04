import { HttpError } from "@/lib/http-error";

const SEPARATOR = "\u0000";

export class ImapNotFoundError extends Error {
  constructor() {
    super("Élément IMAP introuvable");
    this.name = "ImapNotFoundError";
  }
}

export type MessageRef = { path: string; uidValidity: string; uid: number };

const encode = (value: string) => Buffer.from(value, "utf8").toString("base64url");

const decode = (value: string) => {
  const text = Buffer.from(value, "base64url").toString("utf8");
  if (encode(text) !== value) throw new ImapNotFoundError();
  return text;
};

export const encodeFolderId = (path: string) => encode(path);

export const decodeFolderId = (id: string) => {
  const path = decode(id);
  if (!path || path.includes(SEPARATOR) || path.length > 512) throw new ImapNotFoundError();
  return path;
};

export const encodeMessageId = ({ path, uidValidity, uid }: MessageRef) =>
  encode([path, uidValidity, String(uid)].join(SEPARATOR));

export const decodeMessageId = (id: string): MessageRef => {
  const [path, uidValidity, uid, extra] = decode(id).split(SEPARATOR);
  const value = Number(uid);
  if (extra !== undefined || !path || !uidValidity || !/^\d+$/.test(uidValidity) || !Number.isInteger(value) || value < 1) {
    throw new ImapNotFoundError();
  }
  return { path, uidValidity, uid: value };
};

export const encodeAttachmentId = (index: number) => `a${index}`;

export const decodeAttachmentId = (id: string) => {
  const match = /^a(\d{1,4})$/.exec(id);
  if (!match?.[1]) throw new ImapNotFoundError();
  return Number(match[1]);
};

export const encodeOffset = (offset: number) => encode(JSON.stringify({ o: offset }));

export const decodeOffset = (cursor: string | undefined) => {
  if (!cursor) return 0;
  try {
    const value: unknown = JSON.parse(decode(cursor));
    if (typeof value === "object" && value !== null && "o" in value && Number.isInteger(value.o) && Number(value.o) >= 0) {
      return Number(value.o);
    }
  } catch {}
  throw new HttpError(422, "Curseur invalide.", [{ source: "query", field: "cursor", message: "Curseur invalide." }]);
};
