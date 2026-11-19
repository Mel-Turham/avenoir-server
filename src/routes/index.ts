import { Router } from "express";
import { apiLimiter } from "@/middlewares/rate-limit";
import authRoutes from "@/modules/auth/auth.routes";
import healthRoutes from "@/modules/health/health.routes";
import { tasksRouter } from "@/modules/tasks/tasks.routes";
import userRoutes from "@/modules/users/users.routes";
import {
  invitationRouter,
  receivedInvitationRouter,
  workspaceRouter,
} from "@/modules/workspaces/workspaces.routes";

const router = Router();
router.use("/health", healthRoutes);

router.use(apiLimiter);

router.use("/auth", authRoutes);
router.use("/users/me/invitations", receivedInvitationRouter);
router.use("/users", userRoutes);
router.use("/workspaces", workspaceRouter);
router.use("/workspaces/:workspaceId", tasksRouter);
router.use("/invitations", invitationRouter);

export default router;
