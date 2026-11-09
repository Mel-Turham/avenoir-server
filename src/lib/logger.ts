import pino from "pino";
import { env, isProd } from "@/config/env";

export const logger = pino({
  level: env.LOG_LEVEL ?? (isProd ? "info" : "debug"),

  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "res.headers['set-cookie']",
      "*.password",
      "*.passwordHash",
      "*.token",
      "*.accessToken",
      "*.refreshToken",
      "*.resetToken",
      "*.code",
    ],
    censor: "[REDACTED]",
  },

  ...(!isProd && {
    transport: {
      target: "pino-pretty",
      options: {
        colorize: true,
        translateTime: "HH:MM:ss",
        ignore: "pid,hostname,req,res,responseTime",
        messageFormat: "{if req.id}[{req.id}] {end}{msg}",
      },
    },
  }),
});
