import type { Request } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { env } from "@/config/env";

type LimiterOptions = {
  windowMs: number;
  limit: number | ((req: Request) => number);
  message: string;
  skipSuccessfulRequests?: boolean;
  keyGenerator?: (req: Request) => string;
};

const createLimiter = ({ message, ...options }: LimiterOptions) =>
  rateLimit({
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { status: "error", message },
    skip: () => env.NODE_ENV === "test",
    ...options,
  });

const ipKey = (req: Request) => ipKeyGenerator(req.ip ?? "");

const ipEmailKey = (req: Request) => {
  const email =
    typeof req.body?.email === "string"
      ? req.body.email.trim().toLowerCase()
      : "";
  return `${ipKey(req)}:${email}`;
};

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

export const apiLimiter = createLimiter({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: (req) => (req.userId ? env.RATE_LIMIT_MAX : env.RATE_LIMIT_ANON_MAX),
  keyGenerator: (req) =>
    req.userId ? `user:${req.userId}` : `ip:${ipKey(req)}`,
  message: "Trop de requêtes, réessayez dans un instant.",
});

export const sessionLimiter = createLimiter({
  windowMs: 5 * MIN,
  limit: 60,
  keyGenerator: ipKey,
  message: "Trop de renouvellements de session, réessayez dans un instant.",
});

export const signUpLimiter = createLimiter({
  windowMs: HOUR,
  limit: 20,
  message: "Trop d'inscriptions, réessayez plus tard.",
});

export const signInLimiter = createLimiter({
  windowMs: 15 * MIN,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: ipEmailKey,
  message: "Trop de tentatives, réessayez plus tard.",
});

export const emailSendLimiter = createLimiter({
  windowMs: HOUR,
  limit: 5,
  keyGenerator: ipEmailKey,
  message: "Trop de demandes, réessayez dans une heure.",
});

export const emailSendIpLimiter = createLimiter({
  windowMs: HOUR,
  limit: 30,
  keyGenerator: ipKey,
  message: "Trop de demandes, réessayez plus tard.",
});

export const verifyCodeLimiter = createLimiter({
  windowMs: 15 * MIN,
  limit: 20,
  keyGenerator: ipEmailKey,
  message: "Trop de tentatives, réessayez plus tard.",
});

export const tokenLimiter = createLimiter({
  windowMs: 15 * MIN,
  limit: 30,
  keyGenerator: ipKey,
  message: "Trop de tentatives, réessayez plus tard.",
});

export const sensitiveActionLimiter = createLimiter({
  windowMs: 15 * MIN,
  limit: 10,
  keyGenerator: (req) => req.userId ?? ipKey(req),
  message: "Trop de tentatives, réessayez plus tard.",
});

export const avatarUploadLimiter = createLimiter({
  windowMs: HOUR,
  limit: 20,
  keyGenerator: (req) => req.userId ?? ipKey(req),
  message: "Trop de changements de photo, réessayez plus tard.",
});

export const invitationLimiter = createLimiter({
  windowMs: HOUR,
  limit: 30,
  keyGenerator: (req) => req.userId ?? ipKey(req),
  message: "Trop d'invitations envoyées, réessayez plus tard.",
});

export const workspaceImageLimiter = createLimiter({
  windowMs: HOUR,
  limit: 20,
  keyGenerator: (req) => req.userId ?? ipKey(req),
  message: "Trop de changements d'image, réessayez plus tard.",
});

export const chatMessageLimiter = createLimiter({
  windowMs: MIN,
  limit: 60,
  keyGenerator: (req) => req.userId ?? ipKey(req),
  message: "Trop de messages envoyés, ralentissez un peu.",
});

export const chatUploadLimiter = createLimiter({
  windowMs: HOUR,
  limit: 100,
  keyGenerator: (req) => req.userId ?? ipKey(req),
  message: "Trop de fichiers envoyés, réessayez plus tard.",
});

export const pushSubscriptionLimiter = createLimiter({
  windowMs: HOUR,
  limit: 30,
  keyGenerator: (req) => req.userId ?? ipKey(req),
  message: "Trop d'abonnements, réessayez plus tard.",
});

export const integrationConnectLimiter = createLimiter({
  windowMs: 15 * MIN,
  limit: 10,
  keyGenerator: (req) => req.userId ?? ipKey(req),
  message: "Trop de tentatives de connexion, réessayez plus tard.",
});

export const integrationSyncLimiter = createLimiter({
  windowMs: 10 * MIN,
  limit: 6,
  keyGenerator: (req) => req.userId ?? ipKey(req),
  message:
    "Synchronisation déjà demandée récemment, réessayez dans quelques minutes.",
});

export const mailWebhookLimiter = createLimiter({
  windowMs: MIN,
  limit: 1200,
  keyGenerator: ipKey,
  message: "Trop de notifications.",
});

export const mailSendLimiter = createLimiter({
  windowMs: 10 * MIN,
  limit: 30,
  keyGenerator: (req) => req.userId ?? ipKey(req),
  message: "Trop de mails envoyés, réessayez dans quelques minutes.",
});

export const mailAccountLimiter = createLimiter({
  windowMs: 15 * MIN,
  limit: 10,
  keyGenerator: (req) => req.userId ?? ipKey(req),
  message: "Trop de tentatives de connexion de compte mail, réessayez dans quelques minutes.",
});

export const mailLogoLimiter = createLimiter({
  windowMs: MIN,
  limit: 600,
  keyGenerator: ipKey,
  message: "Trop de requêtes, réessayez dans un instant.",
});

export const mailDiscoverLimiter = createLimiter({
  windowMs: 10 * MIN,
  limit: 30,
  keyGenerator: (req) => req.userId ?? ipKey(req),
  message: "Trop de recherches de serveur mail, réessayez dans quelques minutes.",
});
