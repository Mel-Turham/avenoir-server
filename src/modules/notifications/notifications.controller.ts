import type { Request, Response } from "express";
import { sendSuccessResponse } from "@/lib/api-response";
import { HttpError } from "@/lib/http-error";
import { validatedQuery } from "@/middlewares/validate";
import type {
  NotificationListQuery,
  NotificationParams,
  PushSubscriptionInput,
  PushUnsubscribeInput,
  ReadAllInput,
  UpdateNotificationInput,
} from "@/modules/notifications/notifications.schema";
import {
  listNotificationsService,
  markAllReadService,
  pushConfigService,
  subscribePushService,
  unsubscribePushService,
  updateNotificationService,
} from "@/modules/notifications/notifications.service";

const currentUserId = (req: Pick<Request, "userId">) => {
  if (!req.userId) throw new HttpError(401, "Authentification requise");
  return req.userId;
};

export const listNotificationsController = async (req: Request, res: Response) => {
  const result = await listNotificationsService(
    currentUserId(req),
    validatedQuery<NotificationListQuery>(req),
  );
  return sendSuccessResponse(res, result);
};

export const updateNotificationController = async (
  req: Request<NotificationParams, unknown, UpdateNotificationInput>,
  res: Response,
) => {
  const notification = await updateNotificationService(
    currentUserId(req),
    req.params.notificationId,
    req.body,
  );
  return sendSuccessResponse(res, { notification });
};

export const markAllReadController = async (
  req: Request<Record<string, never>, unknown, ReadAllInput>,
  res: Response,
) => {
  const result = await markAllReadService(currentUserId(req), req.body ?? {});
  return sendSuccessResponse(res, result);
};

export const pushConfigController = async (req: Request, res: Response) => {
  currentUserId(req);
  return sendSuccessResponse(res, pushConfigService());
};

export const subscribePushController = async (
  req: Request<Record<string, never>, unknown, PushSubscriptionInput>,
  res: Response,
) => {
  const result = await subscribePushService(currentUserId(req), req.body, req.get("user-agent"));
  return sendSuccessResponse(res, result, 201);
};

export const unsubscribePushController = async (
  req: Request<Record<string, never>, unknown, PushUnsubscribeInput>,
  res: Response,
) => {
  await unsubscribePushService(currentUserId(req), req.body.endpoint);
  return res.status(204).end();
};
