import { z } from "zod";

const blankAsUndefined = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema);

const envSchema = z.object({
  PORT: z.coerce.number().default(8080),
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),

  DATABASE_URL: z.url(),

  CORS_ORIGINS: z
    .string()
    .default("http://localhost:3000")
    .transform((value) =>
      value
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(600),
  RATE_LIMIT_ANON_MAX: z.coerce.number().int().positive().default(120),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),

  JWT_ACCESS_TOKEN_SECRET: z.string(),
  JWT_REFRESH_TOKEN_SECRET: z.string(),
  JWT_ACCESS_TOKEN_EXPIRES_IN: z.string().default("15m"),
  JWT_REFRESH_TOKEN_EXPIRES_IN: z.string().default("7d"),
  OTP_SECRET: z.string(),
  GOOGLE_CLIENT_ID: z.string(),
  GOOGLE_CLIENT_SECRET: z.string(),
  GOOGLE_REDIRECT_URI: z.url(),
  GOOGLE_AUTH_URL: z.url(),
  GOOGLE_TOKEN_URL: z.url(),
  GOOGLE_JWKS_URL: z.url(),
  RESEND_API_KEY: z.string(),
  EMAIL_FROM: z.string(),
  RESEND_TEMPLATE_VERIFY_EMAIL: z.string(),
  RESEND_TEMPLATE_WELCOME_EMAIL: z.string(),
  RESEND_TEMPLATE_RESET_CODE_EMAIL: z.string(),
  RESEND_TEMPLATE_PASSWORD_CHANGE_EMAIL: z.string(),
  RESEND_TEMPLATE_WORKSPACE_INVITATION: z
    .string()
    .default("workspace-invitation"),
  APP_URL: z.url().optional(),
  API_URL: blankAsUndefined(z.url().optional()),
  API_DOCS_ENABLED: z.stringbool().optional(),
  CLOUDINARY_CLOUD_NAME: z.string().min(1),
  CLOUDINARY_API_KEY: z.string().min(1),
  CLOUDINARY_API_SECRET: z.string().min(1),
  CLOUDINARY_FOLDER: z.string().default("avenoir"),
  VAPID_PUBLIC_KEY: blankAsUndefined(z.string().optional()),
  VAPID_PRIVATE_KEY: blankAsUndefined(z.string().optional()),
  VAPID_SUBJECT: blankAsUndefined(
    z
      .string()
      .regex(/^(mailto:|https:\/\/)/, "VAPID_SUBJECT doit commencer par mailto: ou https://")
      .optional(),
  ),
  JOBS_ENABLED: z.stringbool().default(true),
  DIGEST_HOUR: z.coerce.number().int().min(0).max(23).default(7),
  GOOGLE_CALENDAR_REDIRECT_URI: blankAsUndefined(z.url().optional()),
  GOOGLE_CALENDAR_API_URL: z.url().default("https://www.googleapis.com/calendar/v3"),
  GOOGLE_REVOKE_URL: z.url().default("https://oauth2.googleapis.com/revoke"),
  GMAIL_OAUTH_ENABLED: z.stringbool().default(false),
  GMAIL_API_URL: z.url().default("https://gmail.googleapis.com"),
  GOOGLE_PEOPLE_API_URL: z.url().default("https://people.googleapis.com/v1"),
  INTEGRATIONS_ENCRYPTION_KEY: blankAsUndefined(z.string().optional()),
  MICROSOFT_CLIENT_ID: blankAsUndefined(z.string().optional()),
  MICROSOFT_CLIENT_SECRET: blankAsUndefined(z.string().optional()),
  MICROSOFT_AUTHORITY: z.url().default("https://login.microsoftonline.com/common"),
  MICROSOFT_GRAPH_API_URL: z.url().default("https://graph.microsoft.com/v1.0"),
  OUTLOOK_REDIRECT_URI: blankAsUndefined(z.url().optional()),
  OUTLOOK_WEBHOOK_URL: blankAsUndefined(
    z.url().startsWith("https://", "OUTLOOK_WEBHOOK_URL doit être en HTTPS").optional(),
  ),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("Variables d'environnement invalides :");
  console.error(z.prettifyError(parsed.error));
  process.exit(1);
}

export const env = parsed.data;
export const isDev = env.NODE_ENV === "development";
export const isProd = env.NODE_ENV === "production";
export const docsEnabled = env.API_DOCS_ENABLED ?? !isProd;
export const appUrl = (env.APP_URL ?? env.CORS_ORIGINS[0] ?? "").replace(/\/$/, "");
export const apiUrl = (
  env.API_URL ??
  [env.OUTLOOK_REDIRECT_URI, env.GOOGLE_CALENDAR_REDIRECT_URI]
    .filter((u): u is string => Boolean(u))
    .map((u) => new URL(u).origin)[0] ??
  `http://localhost:${env.PORT}`
).replace(/\/$/, "");
