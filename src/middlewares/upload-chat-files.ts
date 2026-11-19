import type { RequestHandler } from "express";
import multer from "multer";
import { HttpError } from "@/lib/http-error";

const MB = 1024 * 1024;
export const MAX_CHAT_FILES = 5;
const MAX_UPLOAD_BYTES = 20 * MB;

export type ChatUploadKind = "image" | "audio" | "file";

export type ChatUpload = {
  kind: ChatUploadKind;
  name: string;
  extension: string;
  mimeType: string;
  size: number;
  buffer: Buffer;
};

const LIMITS: Record<ChatUploadKind, number> = {
  image: 10 * MB,
  audio: 10 * MB,
  file: 20 * MB,
};

const startsWith = (buf: Buffer, hex: string, offset = 0) =>
  buf.subarray(offset, offset + hex.length / 2).toString("hex") === hex;

const ascii = (buf: Buffer, start: number, end: number) =>
  buf.subarray(start, end).toString("ascii");

const IMAGE_SIGNATURES: Record<string, (buf: Buffer) => boolean> = {
  "image/jpeg": (b) => startsWith(b, "ffd8ff"),
  "image/png": (b) => startsWith(b, "89504e470d0a1a0a"),
  "image/webp": (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP",
  "image/gif": (b) => ascii(b, 0, 4) === "GIF8",
};

const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

const isWebm = (b: Buffer) => startsWith(b, "1a45dfa3");
const isOgg = (b: Buffer) => ascii(b, 0, 4) === "OggS";
const isMp4 = (b: Buffer) => ascii(b, 4, 8) === "ftyp";
const isMp3 = (b: Buffer) =>
  ascii(b, 0, 3) === "ID3" || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0);
const isWav = (b: Buffer) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WAVE";

const AUDIO_TYPES: Record<string, { extension: string; check: (b: Buffer) => boolean }> = {
  "audio/webm": { extension: "webm", check: isWebm },
  "audio/ogg": { extension: "ogg", check: isOgg },
  "audio/mp4": { extension: "m4a", check: isMp4 },
  "audio/x-m4a": { extension: "m4a", check: isMp4 },
  "audio/mpeg": { extension: "mp3", check: isMp3 },
  "audio/wav": { extension: "wav", check: isWav },
  "audio/x-wav": { extension: "wav", check: isWav },
};

const isZip = (b: Buffer) => startsWith(b, "504b0304") || startsWith(b, "504b0506");
const isOle = (b: Buffer) => startsWith(b, "d0cf11e0a1b11ae1");
const isText = (b: Buffer) => !b.subarray(0, 8192).includes(0);

const FILE_TYPES: Record<string, { mimeType: string; check: (b: Buffer) => boolean }> = {
  pdf: { mimeType: "application/pdf", check: (b) => ascii(b, 0, 5) === "%PDF-" },
  doc: { mimeType: "application/msword", check: isOle },
  docx: {
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    check: isZip,
  },
  xls: { mimeType: "application/vnd.ms-excel", check: isOle },
  xlsx: {
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    check: isZip,
  },
  ppt: { mimeType: "application/vnd.ms-powerpoint", check: isOle },
  pptx: {
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    check: isZip,
  },
  csv: { mimeType: "text/csv", check: isText },
  txt: { mimeType: "text/plain", check: isText },
  zip: { mimeType: "application/zip", check: isZip },
  rar: { mimeType: "application/vnd.rar", check: (b) => ascii(b, 0, 4) === "Rar!" },
  "7z": { mimeType: "application/x-7z-compressed", check: (b) => startsWith(b, "377abcaf271c") },
};

const decodeName = (raw: string) => {
  const utf8 = Buffer.from(raw, "latin1").toString("utf8");
  const name = utf8.includes("�") ? raw : utf8;
  const cleaned = name
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || "fichier").slice(-200);
};

const extensionOf = (name: string) =>
  name.includes(".") ? (name.split(".").pop() ?? "").toLowerCase() : "";

const fileError = (message: string, status = 422) =>
  new HttpError(status, message, [{ source: "body", field: "files", message }]);

const classify = (file: Express.Multer.File): ChatUpload => {
  const name = decodeName(file.originalname);
  const declared = file.mimetype.split(";")[0]?.trim().toLowerCase() ?? "";
  const { buffer, size } = file;

  const imageCheck = IMAGE_SIGNATURES[declared];
  if (imageCheck) {
    if (!imageCheck(buffer)) throw fileError(`« ${name} » n'est pas une image valide.`);
    return { kind: "image", name, extension: IMAGE_EXTENSIONS[declared] ?? "img", mimeType: declared, size, buffer };
  }

  const audio = AUDIO_TYPES[declared];
  if (audio) {
    if (!audio.check(buffer)) throw fileError(`« ${name} » n'est pas un fichier audio valide.`);
    return { kind: "audio", name, extension: audio.extension, mimeType: declared, size, buffer };
  }

  const extension = extensionOf(name);
  const type = FILE_TYPES[extension];
  if (!type) {
    throw fileError(
      `Le type de « ${name} » n'est pas autorisé (PDF, Office, CSV, TXT, ZIP, RAR, 7Z, images ou audio).`,
    );
  }
  if (!type.check(buffer)) {
    throw fileError(`Le contenu de « ${name} » ne correspond pas à son extension.`);
  }
  return { kind: "file", name, extension, mimeType: type.mimeType, size, buffer };
};

const parser = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: MAX_CHAT_FILES,
    fields: 4,
    fieldSize: 4096,
    parts: MAX_CHAT_FILES + 4,
  },
});

export const uploadChatFiles =
  (field: string): RequestHandler =>
  (req, res, next) => {
    parser.array(field, MAX_CHAT_FILES)(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return next(fileError("Un fichier ne doit pas dépasser 20 Mo.", 413));
        }
        if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") {
          return next(fileError(`Envoyez au plus ${MAX_CHAT_FILES} fichiers dans le champ « ${field} ».`));
        }
        return next(fileError("Envoi de fichiers invalide."));
      }
      if (err) return next(err);

      const files = Array.isArray(req.files) ? req.files : [];
      if (files.length === 0) return next(fileError("Au moins un fichier est requis."));

      try {
        const uploads = files.map(classify);
        for (const upload of uploads) {
          if (upload.size > LIMITS[upload.kind]) {
            const max = LIMITS[upload.kind] / MB;
            throw fileError(`« ${upload.name} » dépasse la taille maximale de ${max} Mo.`, 413);
          }
          if (upload.size === 0) throw fileError(`« ${upload.name} » est vide.`);
        }
        res.locals.chatUploads = uploads;
        next();
      } catch (error) {
        next(error);
      }
    });
  };
