import type { Request, Response } from "express";
import type { z } from "zod";
import { sendSuccessResponse } from "@/lib/api-response";
import { HttpError } from "@/lib/http-error";
import { validatedQuery } from "@/middlewares/validate";
import type {
  CreateEventInput,
  EventListQuery,
  eventParamsSchema,
  UpdateEventInput,
} from "@/modules/events/events.schema";
import {
  createEventService,
  deleteEventService,
  getEventService,
  listEventsService,
  updateEventService,
} from "@/modules/events/events.service";
import type { workspaceParamsSchema } from "@/modules/workspaces/workspaces.schema";

type WorkspaceParams = z.infer<typeof workspaceParamsSchema>;
type EventParams = z.infer<typeof eventParamsSchema>;

const currentUserId = (req: Pick<Request, "userId">) => {
  if (!req.userId) throw new HttpError(401, "Authentification requise");
  return req.userId;
};

export const listEventsController = async (
  req: Request<WorkspaceParams>,
  res: Response,
) => {
  const result = await listEventsService(
    currentUserId(req),
    req.params.workspaceId,
    validatedQuery<EventListQuery>(req),
  );
  return sendSuccessResponse(res, result);
};

export const createEventController = async (
  req: Request<WorkspaceParams, unknown, CreateEventInput>,
  res: Response,
) => {
  const event = await createEventService(
    currentUserId(req),
    req.params.workspaceId,
    req.body,
  );
  return sendSuccessResponse(res, { event }, 201);
};

export const getEventController = async (
  req: Request<EventParams>,
  res: Response,
) => {
  const event = await getEventService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.eventId,
  );
  return sendSuccessResponse(res, { event });
};

export const updateEventController = async (
  req: Request<EventParams, unknown, UpdateEventInput>,
  res: Response,
) => {
  const event = await updateEventService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.eventId,
    req.body,
  );
  return sendSuccessResponse(res, { event });
};

export const deleteEventController = async (
  req: Request<EventParams>,
  res: Response,
) => {
  await deleteEventService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.eventId,
  );
  return res.status(204).end();
};
