import { Router } from "express";
import { paginationQuerySchema } from "@/lib/pagination";
import { sensitiveActionLimiter } from "@/middlewares/rate-limit";
import { requireAuth } from "@/middlewares/require-auth";
import { validate } from "@/middlewares/validate";
import {
  listSessionsController,
  revokeOtherSessionsController,
  revokeSessionController,
} from "@/modules/sessions/sessions.controller";
import { sessionParamsSchema } from "@/modules/sessions/sessions.schema";

export const sessionsRouter = Router();
sessionsRouter.use(requireAuth);

sessionsRouter.get(
  "/",
  validate({ query: paginationQuerySchema }),
  listSessionsController,
);
sessionsRouter.delete(
  "/",
  sensitiveActionLimiter,
  revokeOtherSessionsController,
);
sessionsRouter.delete(
  "/:sessionId",
  sensitiveActionLimiter,
  validate({ params: sessionParamsSchema }),
  revokeSessionController,
);
