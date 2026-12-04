import { Router } from "express";
import {
  integrationConnectLimiter,
  integrationSyncLimiter,
  mailWebhookLimiter,
  tokenLimiter,
} from "@/middlewares/rate-limit";
import { requireAuth } from "@/middlewares/require-auth";
import { validate } from "@/middlewares/validate";
import {
  disconnectGoogleController,
  disconnectOutlookController,
  googleCallbackController,
  googleConnectController,
  integrationsStatusController,
  outlookCallbackController,
  outlookConnectController,
  outlookWebhookController,
  syncNowController,
  updateCalendarsController,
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
integrationsRouter.post("/google/connect", integrationConnectLimiter, googleConnectController);
integrationsRouter.patch(
  "/google/calendars",
  validate({ body: calendarSelectionSchema }),
  updateCalendarsController,
);
integrationsRouter.post("/google/sync", integrationSyncLimiter, syncNowController);
integrationsRouter.delete(
  "/google",
  validate({ query: disconnectQuerySchema }),
  disconnectGoogleController,
);

integrationsRouter.post("/outlook/connect", integrationConnectLimiter, outlookConnectController);
integrationsRouter.delete("/outlook", disconnectOutlookController);
