import type { RequestHandler } from "express";
import multer from "multer";
import { HttpError } from "@/lib/http-error";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);

const hasImageSignature = (buf: Buffer) => {
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng = buf.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
  const isWebp =
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP";
  return isJpeg || isPng || isWebp;
};

const parser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 0 },
  fileFilter: (_req, file, cb) => {
    cb(null, ALLOWED_MIME.has(file.mimetype));
  },
});

const fileError = (message: string, status = 422) =>
  new HttpError(status, message, [{ source: "body", field: "file", message }]);

export const uploadImage =
  (field: string): RequestHandler =>
  (req, res, next) => {
    parser.single(field)(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return next(fileError("L'image ne doit pas dépasser 5 Mo.", 413));
        }
        return next(fileError("Envoyez une seule image dans le champ prévu."));
      }
      if (err) return next(err);

      if (!req.file) {
        return next(fileError("Image requise (JPEG, PNG ou WebP)."));
      }
      if (!hasImageSignature(req.file.buffer)) {
        return next(fileError("Le fichier n'est pas une image valide."));
      }
      next();
    });
  };
