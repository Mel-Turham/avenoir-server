import { Router } from "express";
import { pushSubscriptionLimiter } from "@/middlewares/rate-limit";
import { requireAuth } from "@/middlewares/require-auth";
import { validate } from "@/middlewares/validate";
import {
  listNotificationsController,
  markAllReadController,
  pushConfigController,
  subscribePushController,
  unsubscribePushController,
  updateNotificationController,
} from "@/modules/notifications/notifications.controller";
import {
  notificationListQuerySchema,
  notificationParamsSchema,
  pushSubscriptionSchema,
  pushUnsubscribeSchema,
  readAllSchema,
  updateNotificationSchema,
} from "@/modules/notifications/notifications.schema";

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

notificationsRouter.get("/", validate({ query: notificationListQuerySchema }), listNotificationsController);
notificationsRouter.post("/read-all", validate({ body: readAllSchema }), markAllReadController);
notificationsRouter.patch(
  "/:notificationId",
  validate({ params: notificationParamsSchema, body: updateNotificationSchema }),
  updateNotificationController,
);

export const pushRouter = Router();
pushRouter.use(requireAuth);

pushRouter.get("/config", pushConfigController);
pushRouter.post(
  "/subscriptions",
  pushSubscriptionLimiter,
  validate({ body: pushSubscriptionSchema }),
  subscribePushController,
);
pushRouter.delete(
  "/subscriptions",
  validate({ body: pushUnsubscribeSchema }),
  unsubscribePushController,
);
