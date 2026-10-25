import { rateLimit } from "express-rate-limit";
import { env } from "@/config/env";

export const apiLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_MAX,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { status: "error", message: "Trop de requêtes, réessayez plus tard." },
});

// Plus strict, pour les routes sensibles (login, inscription...)
export const strictLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { status: "error", message: "Trop de tentatives, réessayez plus tard." },
});
