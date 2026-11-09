import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Request } from "express";
import pinoHttp from "pino-http";
import { logger } from "@/lib/logger";

const SENSITIVE_PARAMS = new Set([
  "code",
  "state",
  "token",
  "access_token",
  "refresh_token",
  "id_token",
  "code_verifier",
  "password",
]);

const sanitizeUrl = (rawUrl = ""): string => {
  const index = rawUrl.indexOf("?");
  if (index === -1) return rawUrl;

  const path = rawUrl.slice(0, index);
  const params = new URLSearchParams(rawUrl.slice(index + 1));
  for (const key of params.keys()) {
    if (SENSITIVE_PARAMS.has(key.toLowerCase())) params.set(key, "REDACTED");
  }
  return `${path}?${params.toString()}`;
};

const getUrl = (req: IncomingMessage) =>
  sanitizeUrl((req as Request).originalUrl ?? req.url);

const REQUEST_ID_PATTERN = /^[\w-]{1,64}$/;

export const requestLogger = pinoHttp({
  logger,
  genReqId: (req, res) => {
    const incoming = req.headers["x-request-id"];
    const id =
      typeof incoming === "string" && REQUEST_ID_PATTERN.test(incoming)
        ? incoming
        : randomUUID();
    res.setHeader("X-Request-Id", id);
    return id;
  },

  autoLogging: {
    ignore: (req) =>
      (req as Request).originalUrl?.startsWith("/api/v1/health") ?? false,
  },

  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return "error";
    if (res.statusCode >= 400) return "warn";
    return "info";
  },

  customSuccessMessage: (req, res, responseTime) =>
    `${req.method} ${getUrl(req)} ${res.statusCode} - ${Math.round(responseTime)}ms`,

  customErrorMessage: (req, res, err) =>
    `${req.method} ${getUrl(req)} ${res.statusCode} - ${err.message}`,

  serializers: {
    req: (req) => ({
      id: req.id,
      method: req.method,
      url: sanitizeUrl(req.url),
      ip: req.remoteAddress,
    }),
    res: (res) => ({ statusCode: res.statusCode }),
  },
});
