import type { RequestHandler, Response } from "express";
import multer from "multer";
import type { ZodType } from "zod";
import { HttpError } from "@/lib/http-error";

const MB = 1024 * 1024;
export const MAX_MAIL_FILES = 10;
export const MAX_MAIL_UPLOAD_BYTES = 25 * MB;
const MAX_MESSAGE_FIELD_BYTES = MB;

export type MailUpload = {
  name: string;
  contentType: string;
  size: number;
  buffer: Buffer;
};

const BLOCKED_EXTENSIONS = new Set([
  "exe", "com", "bat", "cmd", "scr", "pif", "msi", "msp", "cpl", "jar",
  "js", "jse", "vbs", "vbe", "wsf", "wsh", "ps1", "psm1", "hta", "reg", "lnk", "dll",
]);

const MIME_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

const decodeName = (raw: string) => {
  const utf8 = Buffer.from(raw, "latin1").toString("utf8");
  const name = utf8.includes("�") ? raw : utf8;
  const cleaned = name
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || "fichier").slice(-200);
};

const fieldError = (field: string, message: string, status = 422) =>
  new HttpError(status, message, [{ source: "body", field, message }]);

const toUpload = (file: Express.Multer.File): MailUpload => {
  const name = decodeName(file.originalname);
  const extension = name.includes(".") ? (name.split(".").pop() ?? "").toLowerCase() : "";
  if (BLOCKED_EXTENSIONS.has(extension)) {
    throw fieldError("files", `Les fichiers .${extension} ne peuvent pas être envoyés par mail.`);
  }
  if (file.size === 0) throw fieldError("files", `« ${name} » est vide.`);
  const declared = file.mimetype.split(";")[0]?.trim().toLowerCase() ?? "";
  return {
    name,
    contentType: MIME_TYPE.test(declared) ? declared : "application/octet-stream",
    size: file.size,
    buffer: file.buffer,
  };
};

const parser = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_MAIL_UPLOAD_BYTES,
    files: MAX_MAIL_FILES,
    fields: 1,
    fieldSize: MAX_MESSAGE_FIELD_BYTES,
    parts: MAX_MAIL_FILES + 1,
  },
});

const parseJson = (raw: unknown) => {
  if (typeof raw !== "string") return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    return value;
  } catch {
    return undefined;
  }
};

export const uploadMailMessage =
  (schema: ZodType): RequestHandler =>
  (req, res, next) => {
    parser.array("files", MAX_MAIL_FILES)(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return next(fieldError("files", "Une pièce jointe ne doit pas dépasser 25 Mo.", 413));
        }
        if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") {
          return next(fieldError("files", `Joignez au plus ${MAX_MAIL_FILES} fichiers dans le champ « files ».`));
        }
        if (err.code === "LIMIT_FIELD_VALUE") {
          return next(fieldError("message", "Le message est trop volumineux.", 413));
        }
        return next(fieldError("message", "Envoi du message invalide."));
      }
      if (err) return next(err);

      try {
        const files = (Array.isArray(req.files) ? req.files : []).map(toUpload);
        const total = files.reduce((sum, f) => sum + f.size, 0);
        if (total > MAX_MAIL_UPLOAD_BYTES) {
          throw fieldError("files", "Les pièces jointes ne doivent pas dépasser 25 Mo au total.", 413);
        }

        const payload = parseJson(req.body?.message);
        if (payload === undefined) throw fieldError("message", "Le champ « message » doit contenir du JSON.");
        const parsed = schema.safeParse(payload);
        if (!parsed.success) {
          throw new HttpError(
            422,
            "Données invalides",
            parsed.error.issues.map((issue) => ({
              source: "body" as const,
              field: ["message", ...issue.path].join("."),
              message: issue.message,
            })),
          );
        }

        res.locals.mailInput = parsed.data;
        res.locals.mailFiles = files;
        next();
      } catch (error) {
        next(error);
      }
    });
  };

export const mailInputOf = <T>(res: Response): T => res.locals.mailInput as T;

export const mailFilesOf = (res: Response): MailUpload[] => res.locals.mailFiles as MailUpload[];
