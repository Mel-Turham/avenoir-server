import { Router } from "express";
import { apiLimiter } from "@/middlewares/rate-limit";
import { identifyUser } from "@/middlewares/require-auth";
import authRoutes from "@/modules/auth/auth.routes";
import { chatRouter } from "@/modules/chat/chat.routes";
import { notificationsRouter, pushRouter } from "@/modules/notifications/notifications.routes";
import healthRoutes from "@/modules/health/health.routes";
import {
  integrationsCallbackRouter,
  integrationsRouter,
  integrationsWebhookRouter,
} from "@/modules/integrations/integrations.routes";
import { mailLogosRouter } from "@/modules/mail/mail.logos.routes";
import { mailRouter } from "@/modules/mail/mail.routes";
import { dashboardRouter } from "@/modules/dashboard/dashboard.routes";
import { eventsRouter } from "@/modules/events/events.routes";
import { tasksRouter } from "@/modules/tasks/tasks.routes";
import { sessionsRouter } from "@/modules/sessions/sessions.routes";
import { teamRouter } from "@/modules/team/team.routes";
import { timezonesRouter } from "@/modules/timezones/timezones.routes";
import userRoutes from "@/modules/users/users.routes";
import {
  invitationRouter,
  receivedInvitationRouter,
  workspaceRouter,
} from "@/modules/workspaces/workspaces.routes";

const router = Router();
router.use("/health", healthRoutes);
router.use("/auth", authRoutes);
router.use("/integrations", integrationsWebhookRouter);
router.use("/mail/logos", mailLogosRouter);

router.use(identifyUser);
router.use(apiLimiter);

router.use("/timezones", timezonesRouter);
router.use("/users/me/invitations", receivedInvitationRouter);
router.use("/users/me/notifications", notificationsRouter);
router.use("/users/me/push", pushRouter);
router.use("/users/me/sessions", sessionsRouter);
router.use("/users/me/mail", mailRouter);
router.use("/users", userRoutes);
router.use("/workspaces", workspaceRouter);
router.use("/workspaces/:workspaceId", tasksRouter);
router.use("/workspaces/:workspaceId", eventsRouter);
router.use("/workspaces/:workspaceId", teamRouter);
router.use("/workspaces/:workspaceId", dashboardRouter);
router.use("/workspaces/:workspaceId", chatRouter);
router.use("/invitations", invitationRouter);
router.use("/integrations", integrationsCallbackRouter);
router.use("/integrations", integrationsRouter);

export default router;
