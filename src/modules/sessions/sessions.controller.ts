import type { Request, Response } from "express";
import { sendSuccessResponse } from "@/lib/api-response";
import { HttpError } from "@/lib/http-error";
import type { PaginationQuery } from "@/lib/pagination";
import { validatedQuery } from "@/middlewares/validate";
import type { SessionParams } from "@/modules/sessions/sessions.schema";
import {
  listSessionsService,
  revokeOtherSessionsService,
  revokeSessionService,
} from "@/modules/sessions/sessions.service";

const currentUserId = (req: Pick<Request, "userId">) => {
  if (!req.userId) throw new HttpError(401, "Authentification requise");
  return req.userId;
};

export const listSessionsController = async (req: Request, res: Response) => {
  const result = await listSessionsService(
    currentUserId(req),
    req.sessionId,
    validatedQuery<PaginationQuery>(req),
  );
  return sendSuccessResponse(res, result);
};

export const revokeSessionController = async (
  req: Request<SessionParams>,
  res: Response,
) => {
  await revokeSessionService(
    currentUserId(req),
    req.sessionId,
    req.params.sessionId,
  );
  return res.status(204).end();
};

export const revokeOtherSessionsController = async (
  req: Request,
  res: Response,
) => {
  const result = await revokeOtherSessionsService(
    currentUserId(req),
    req.sessionId,
  );
  return sendSuccessResponse(res, result);
};
