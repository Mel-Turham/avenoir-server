import { type Request, type Response, Router } from "express";
import type { z } from "zod";
import { sendSuccessResponse } from "@/lib/api-response";
import { HttpError } from "@/lib/http-error";
import { type PaginationQuery, paginationQuerySchema } from "@/lib/pagination";
import { requireAuth } from "@/middlewares/require-auth";
import { validate, validatedQuery } from "@/middlewares/validate";
import {
  categoryStatsService,
  dashboardService,
} from "@/modules/dashboard/dashboard.service";
import { workspaceParamsSchema } from "@/modules/workspaces/workspaces.schema";

type WorkspaceParams = z.infer<typeof workspaceParamsSchema>;

const currentUserId = (req: Pick<Request, "userId">) => {
  if (!req.userId) throw new HttpError(401, "Authentification requise");
  return req.userId;
};

export const dashboardRouter = Router({ mergeParams: true });
dashboardRouter.use(requireAuth);

dashboardRouter.get(
  "/dashboard",
  validate({ params: workspaceParamsSchema }),
  async (req: Request<WorkspaceParams>, res: Response) => {
    const dashboard = await dashboardService(currentUserId(req), req.params.workspaceId);
    return sendSuccessResponse(res, { dashboard });
  },
);

dashboardRouter.get(
  "/category-stats",
  validate({ params: workspaceParamsSchema, query: paginationQuerySchema }),
  async (req: Request<WorkspaceParams>, res: Response) => {
    const result = await categoryStatsService(
      currentUserId(req),
      req.params.workspaceId,
      validatedQuery<PaginationQuery>(req),
    );
    return sendSuccessResponse(res, result);
  },
);
