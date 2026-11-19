import { Router } from "express";
import { requireAuth } from "@/middlewares/require-auth";
import { validate } from "@/middlewares/validate";
import {
  createEventController,
  deleteEventController,
  getEventController,
  listEventsController,
  updateEventController,
} from "@/modules/events/events.controller";
import {
  createEventSchema,
  eventListQuerySchema,
  eventParamsSchema,
  updateEventSchema,
} from "@/modules/events/events.schema";
import { workspaceParamsSchema } from "@/modules/workspaces/workspaces.schema";

export const eventsRouter = Router({ mergeParams: true });
eventsRouter.use(requireAuth);

eventsRouter.get(
  "/events",
  validate({ params: workspaceParamsSchema, query: eventListQuerySchema }),
  listEventsController,
);
eventsRouter.post(
  "/events",
  validate({ params: workspaceParamsSchema, body: createEventSchema }),
  createEventController,
);
eventsRouter.get(
  "/events/:eventId",
  validate({ params: eventParamsSchema }),
  getEventController,
);
eventsRouter.patch(
  "/events/:eventId",
  validate({ params: eventParamsSchema, body: updateEventSchema }),
  updateEventController,
);
eventsRouter.delete(
  "/events/:eventId",
  validate({ params: eventParamsSchema }),
  deleteEventController,
);
