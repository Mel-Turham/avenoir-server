import { hostname } from "node:os";
import pino from "pino";
import { env, isDev } from "@/config/env";

export const logger = pino({
  level: env.LOG_LEVEL,

  base: {
    pid: process.pid,
    hostname: hostname(),
    service: "tymora-api",
    environment: env.NODE_ENV,
  },

  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      'req.headers["x-api-key"]',
      'res.headers["set-cookie"]',
      "req.body.password",
      "password",
      "token",
      "accessToken",
      "refreshToken",
      "secret",
      "apiKey",
      "*.password",
      "*.token",
      "*.accessToken",
      "*.refreshToken",
      "*.secret",
      "*.apiKey",
    ],
    censor: "[REDACTED]",
  },

  transport: isDev
    ? {
        target: "pino-pretty",
        options: {
          colorize: true,
          translateTime: "SYS:HH:MM:ss",
          ignore: "pid,hostname,service,environment",
        },
      }
    : undefined,
});
