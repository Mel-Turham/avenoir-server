import type { Request, Response } from "express";
import { appUrl, isProd } from "@/config/env";
import { sendSuccessResponse } from "@/lib/api-response";
import { HttpError } from "@/lib/http-error";
import { validatedQuery } from "@/middlewares/validate";
import {
  type CalendarSelectionInput,
  callbackQuerySchema,
  type DisconnectQuery,
} from "@/modules/integrations/integrations.schema";
import {
  completeGoogleConnectService,
  disconnectGoogleService,
  integrationsStatusService,
  startGoogleConnectService,
  syncNowService,
  updateCalendarSelectionService,
} from "@/modules/integrations/integrations.service";
import { CallbackError } from "@/modules/integrations/oauth-state";

export const GOOGLE_OAUTH_COOKIE = "avenoir_gcal_oauth";
const COOKIE_PATH = "/api/v1/integrations/google";

const currentUserId = (req: Pick<Request, "userId">) => {
  if (!req.userId) throw new HttpError(401, "Authentification requise");
  return req.userId;
};

const settingsUrl = (params: Record<string, string>) =>
  `${appUrl}/settings/integrations?${new URLSearchParams(params)}`;

export const integrationsStatusController = async (req: Request, res: Response) => {
  return sendSuccessResponse(res, await integrationsStatusService(currentUserId(req)));
};

export const googleConnectController = async (req: Request, res: Response) => {
  const { url, binding, ttlMs } = await startGoogleConnectService(currentUserId(req));
  res.cookie(GOOGLE_OAUTH_COOKIE, binding, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: COOKIE_PATH,
    maxAge: ttlMs,
  });
  return sendSuccessResponse(res, { url });
};

export const googleCallbackController = async (req: Request, res: Response) => {
  const binding: unknown = req.cookies?.[GOOGLE_OAUTH_COOKIE];
  res.clearCookie(GOOGLE_OAUTH_COOKIE, { path: COOKIE_PATH });

  const query = callbackQuerySchema.safeParse(req.query);
  if (!query.success) return res.redirect(settingsUrl({ google: "error", reason: "invalid_state" }));
  const { code, state, error } = query.data;
  if (error) return res.redirect(settingsUrl({ google: "error", reason: "denied" }));
  if (!code || !state) return res.redirect(settingsUrl({ google: "error", reason: "invalid_state" }));

  try {
    await completeGoogleConnectService({
      code,
      state,
      binding: typeof binding === "string" ? binding : undefined,
    });
    return res.redirect(settingsUrl({ google: "connected" }));
  } catch (err) {
    const reason = err instanceof CallbackError ? err.reason : "failed";
    if (!(err instanceof CallbackError)) req.log.error({ err }, "Google Calendar callback failed");
    return res.redirect(settingsUrl({ google: "error", reason }));
  }
};

export const updateCalendarsController = async (
  req: Request<Record<string, never>, unknown, CalendarSelectionInput>,
  res: Response,
) => {
  return sendSuccessResponse(res, await updateCalendarSelectionService(currentUserId(req), req.body));
};

export const syncNowController = async (req: Request, res: Response) => {
  return sendSuccessResponse(res, await syncNowService(currentUserId(req)), 202);
};

export const disconnectGoogleController = async (req: Request, res: Response) => {
  const { removeCalendar } = validatedQuery<DisconnectQuery>(req);
  await disconnectGoogleService(currentUserId(req), removeCalendar);
  return res.status(204).end();
};
