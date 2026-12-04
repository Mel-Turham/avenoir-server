import { Router } from "express";
import {
  integrationConnectLimiter,
  integrationSyncLimiter,
  mailWebhookLimiter,
  tokenLimiter,
} from "@/middlewares/rate-limit";
import { requireAuth } from "@/middlewares/require-auth";
import { validate } from "@/middlewares/validate";
import type { CalendarProviderName } from "@/modules/integrations/calendar/calendar.provider";
import {
  calendarControllers,
  gmailConnectController,
  googleCallbackController,
  integrationsStatusController,
  outlookCallbackController,
  outlookConnectController,
  outlookWebhookController,
} from "@/modules/integrations/integrations.controller";
import { calendarSelectionSchema, disconnectQuerySchema } from "@/modules/integrations/integrations.schema";

export const integrationsCallbackRouter = Router();
integrationsCallbackRouter.get("/google/callback", tokenLimiter, googleCallbackController);
integrationsCallbackRouter.get("/outlook/callback", tokenLimiter, outlookCallbackController);

export const integrationsWebhookRouter = Router();
integrationsWebhookRouter.post("/outlook/webhook", mailWebhookLimiter, outlookWebhookController);

export const integrationsRouter = Router();
integrationsRouter.use(requireAuth);

integrationsRouter.get("/", integrationsStatusController);
const calendarRoutes = (prefix: string, provider: CalendarProviderName) => {
  const controllers = calendarControllers(provider);
  integrationsRouter.post(`${prefix}/connect`, integrationConnectLimiter, controllers.connect);
  integrationsRouter.patch(`${prefix}/calendars`, validate({ body: calendarSelectionSchema }), controllers.updateCalendars);
  integrationsRouter.post(`${prefix}/sync`, integrationSyncLimiter, controllers.syncNow);
  integrationsRouter.delete(prefix, validate({ query: disconnectQuerySchema }), controllers.disconnect);
};

integrationsRouter.post("/google/mail/connect", integrationConnectLimiter, gmailConnectController);
calendarRoutes("/google", "google");
calendarRoutes("/outlook/calendar", "outlook");

integrationsRouter.post("/outlook/connect", integrationConnectLimiter, outlookConnectController);
