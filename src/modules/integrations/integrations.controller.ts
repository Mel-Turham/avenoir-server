import type { Request, Response } from "express";
import { appUrl, isProd } from "@/config/env";
import { logger } from "@/lib/logger";
import { sendSuccessResponse } from "@/lib/api-response";
import { HttpError } from "@/lib/http-error";
import { validatedQuery } from "@/middlewares/validate";
import {
  type CalendarSelectionInput,
  callbackQuerySchema,
  type DisconnectQuery,
} from "@/modules/integrations/integrations.schema";
import type { CalendarProviderName } from "@/modules/integrations/calendar/calendar.provider";
import {
  disconnectCalendarService,
  integrationsStatusService,
  startCalendarConnectService,
  syncNowService,
  updateCalendarSelectionService,
} from "@/modules/integrations/integrations.service";
import { completeGoogleCallbackService, startGmailConnectService } from "@/modules/integrations/google/gmail.service";
import { CallbackError } from "@/modules/integrations/oauth-state";
import {
  completeOutlookCallbackService,
  startOutlookConnectService,
} from "@/modules/integrations/outlook/outlook.service";
import { handleMailNotifications } from "@/modules/mail/providers/outlook/outlook.realtime";

export const GOOGLE_OAUTH_COOKIE = "avenoir_gcal_oauth";
const COOKIE_PATH = "/api/v1/integrations/google";
export const OUTLOOK_OAUTH_COOKIE = "avenoir_outlook_oauth";
const OUTLOOK_COOKIE_PATH = "/api/v1/integrations/outlook";
const MAX_VALIDATION_TOKEN_LENGTH = 1024;

const currentUserId = (req: Pick<Request, "userId">) => {
  if (!req.userId) throw new HttpError(401, "Authentification requise");
  return req.userId;
};

const settingsUrl = (params: Record<string, string>) =>
  `${appUrl}/settings/integrations?${new URLSearchParams(params)}`;

export const integrationsStatusController = async (req: Request, res: Response) => {
  return sendSuccessResponse(res, await integrationsStatusService(currentUserId(req)));
};

const oauthCookie = (res: Response, provider: CalendarProviderName, binding: string, ttlMs: number) => {
  res.cookie(provider === "google" ? GOOGLE_OAUTH_COOKIE : OUTLOOK_OAUTH_COOKIE, binding, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: provider === "google" ? COOKIE_PATH : OUTLOOK_COOKIE_PATH,
    maxAge: ttlMs,
  });
};

export const calendarControllers = (provider: CalendarProviderName) => ({
  connect: async (req: Request, res: Response) => {
    const { url, binding, ttlMs } = await startCalendarConnectService(currentUserId(req), provider);
    oauthCookie(res, provider, binding, ttlMs);
    return sendSuccessResponse(res, { url });
  },
  updateCalendars: async (req: Request<Record<string, never>, unknown, CalendarSelectionInput>, res: Response) => {
    return sendSuccessResponse(res, await updateCalendarSelectionService(currentUserId(req), provider, req.body));
  },
  syncNow: async (req: Request, res: Response) => {
    return sendSuccessResponse(res, await syncNowService(currentUserId(req), provider), 202);
  },
  disconnect: async (req: Request, res: Response) => {
    const { removeCalendar } = validatedQuery<DisconnectQuery>(req);
    await disconnectCalendarService(currentUserId(req), provider, removeCalendar);
    return res.status(204).end();
  },
});

export const googleCallbackController = async (req: Request, res: Response) => {
  const binding: unknown = req.cookies?.[GOOGLE_OAUTH_COOKIE];
  res.clearCookie(GOOGLE_OAUTH_COOKIE, { path: COOKIE_PATH });

  const query = callbackQuerySchema.safeParse(req.query);
  if (!query.success) return res.redirect(settingsUrl({ google: "error", reason: "invalid_state" }));
  const { code, state, error } = query.data;
  if (error) return res.redirect(settingsUrl({ google: "error", reason: "denied" }));
  if (!code || !state) return res.redirect(settingsUrl({ google: "error", reason: "invalid_state" }));

  try {
    const result = await completeGoogleCallbackService({
      code,
      state,
      binding: typeof binding === "string" ? binding : undefined,
    });
    return res.redirect(
      settingsUrl(
        result.purpose === "mail" ? { gmail: "connected", accountId: result.accountId } : { google: "connected" },
      ),
    );
  } catch (err) {
    const reason = err instanceof CallbackError ? err.reason : "failed";
    if (!(err instanceof CallbackError)) req.log.error({ err }, "Google callback failed");
    const key = err instanceof CallbackError && err.purpose === "mail" ? "gmail" : "google";
    return res.redirect(settingsUrl({ [key]: "error", reason }));
  }
};

export const gmailConnectController = async (req: Request, res: Response) => {
  const { url, binding, ttlMs } = await startGmailConnectService(currentUserId(req));
  res.cookie(GOOGLE_OAUTH_COOKIE, binding, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: COOKIE_PATH,
    maxAge: ttlMs,
  });
  return sendSuccessResponse(res, { url });
};

export const outlookConnectController = async (req: Request, res: Response) => {
  const { url, binding, ttlMs } = await startOutlookConnectService(currentUserId(req));
  res.cookie(OUTLOOK_OAUTH_COOKIE, binding, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: OUTLOOK_COOKIE_PATH,
    maxAge: ttlMs,
  });
  return sendSuccessResponse(res, { url });
};

export const outlookCallbackController = async (req: Request, res: Response) => {
  const binding: unknown = req.cookies?.[OUTLOOK_OAUTH_COOKIE];
  res.clearCookie(OUTLOOK_OAUTH_COOKIE, { path: OUTLOOK_COOKIE_PATH });

  const query = callbackQuerySchema.safeParse(req.query);
  if (!query.success) return res.redirect(settingsUrl({ outlook: "error", reason: "invalid_state" }));
  const { code, state, error } = query.data;
  if (error) return res.redirect(settingsUrl({ outlook: "error", reason: "denied" }));
  if (!code || !state) return res.redirect(settingsUrl({ outlook: "error", reason: "invalid_state" }));

  try {
    const result = await completeOutlookCallbackService({
      code,
      state,
      binding: typeof binding === "string" ? binding : undefined,
    });
    return res.redirect(
      settingsUrl(
        result.purpose === "calendar"
          ? { outlookCalendar: "connected" }
          : { outlook: "connected", accountId: result.accountId },
      ),
    );
  } catch (err) {
    const reason = err instanceof CallbackError ? err.reason : "failed";
    if (!(err instanceof CallbackError)) req.log.error({ err }, "Outlook callback failed");
    const key = err instanceof CallbackError && err.purpose === "calendar" ? "outlookCalendar" : "outlook";
    return res.redirect(settingsUrl({ [key]: "error", reason }));
  }
};

export const outlookWebhookController = (req: Request, res: Response) => {
  const token = req.query.validationToken;
  if (typeof token === "string") {
    if (token.length > MAX_VALIDATION_TOKEN_LENGTH) return res.status(400).end();
    return res.status(200).type("text/plain").send(token);
  }
  res.status(202).end();
  handleMailNotifications(req.body).catch((err) => logger.error({ err }, "Notifications Outlook non traitées"));
};
