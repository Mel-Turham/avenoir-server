import type { Request, Response } from "express";
import { sendSuccessResponse } from "@/lib/api-response";
import { HttpError } from "@/lib/http-error";
import type {
  ChangePasswordInput,
  DeleteAccountInput,
  UpdateProfileInput,
  UpdateSettingsInput,
} from "@/modules/users/users.schema";
import {
  changePasswordService,
  deleteAccountService,
  getMeService,
  getSettingsService,
  removeAvatarService,
  updateAvatarService,
  updateProfileService,
  updateSettingsService,
} from "@/modules/users/users.service";
import { clearRefreshCookie, setRefreshCookie } from "@/utils/cookies";

const currentUserId = (req: Pick<Request, "userId">) => {
  if (!req.userId) throw new HttpError(401, "Authentification requise");
  return req.userId;
};

export const getMeController = async (req: Request, res: Response) => {
  const { user, settings } = await getMeService(currentUserId(req));
  return sendSuccessResponse(res, { user, settings });
};

export const updateMeController = async (
  req: Request<unknown, unknown, UpdateProfileInput>,
  res: Response,
) => {
  const user = await updateProfileService(currentUserId(req), req.body);
  return sendSuccessResponse(res, { user });
};

export const getSettingsController = async (req: Request, res: Response) => {
  const settings = await getSettingsService(currentUserId(req));
  return sendSuccessResponse(res, { settings });
};

export const updateSettingsController = async (
  req: Request<unknown, unknown, UpdateSettingsInput>,
  res: Response,
) => {
  const settings = await updateSettingsService(currentUserId(req), req.body);
  return sendSuccessResponse(res, { settings });
};

export const changePasswordController = async (
  req: Request<unknown, unknown, ChangePasswordInput>,
  res: Response,
) => {
  const { accessToken, refreshToken } = await changePasswordService(
    currentUserId(req),
    req.body,
    { userAgent: req.get("user-agent"), ip: req.ip },
  );
  setRefreshCookie(res, refreshToken);
  return sendSuccessResponse(res, { accessToken });
};

export const deleteMeController = async (
  req: Request<unknown, unknown, DeleteAccountInput>,
  res: Response,
) => {
  await deleteAccountService(currentUserId(req), req.body);
  clearRefreshCookie(res);
  return res.status(204).end();
};

export const updateAvatarController = async (req: Request, res: Response) => {
  if (!req.file) throw new HttpError(422, "Image requise");
  const user = await updateAvatarService(currentUserId(req), req.file.buffer);
  return sendSuccessResponse(res, { user });
};

export const removeAvatarController = async (req: Request, res: Response) => {
  const user = await removeAvatarService(currentUserId(req));
  return sendSuccessResponse(res, { user });
};
