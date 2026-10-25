import type { CorsOptions } from "cors";
import { env } from "@/config/env";
import { HttpError } from "@/lib/http-error";

export const corsOptions: CorsOptions = {
  origin: (origin, callback) => {
    if (!origin || env.CORS_ORIGINS.includes(origin)) {
      return callback(null, true);
    }
    callback(new HttpError(403, `Origine non autorisée par CORS : ${origin}`));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  maxAge: 600,
};
