import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { env } from "@/config/env";

type LimiterOptions = {
  windowMs: number;
  limit: number;
  message: string;
  skipSuccessfulRequests?: boolean;
  keyGenerator?: Parameters<typeof rateLimit>[0] extends infer O
    ? O extends { keyGenerator?: infer K }
      ? K
      : never
    : never;
};

const createLimiter = ({ message, ...options }: LimiterOptions) => {
  return rateLimit({
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      status: "error",
      message,
    },
    skip: () => env.NODE_ENV === "test",
    ...options,
  });
};

export const apiLimiter = createLimiter({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_MAX,
  message: "Trop de requêtes, réessayez plus tard.",
});

export const signUpLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  message: "Trop de tentatives d'inscriptions, réessayez plus tard.",
});

export const signInLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  message: "Trop de tentatives, réessayez plus tard.",
  keyGenerator: (req) => {
    const email =
      typeof req.body?.email === "string" ? req.body.email.toLowerCase() : "";
    return `${ipKeyGenerator(req.ip ?? "")}:${email}`;
  },
});

export const emailLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  message: "Trop de demandes, réessayez plus tard.",
});
