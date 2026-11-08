import type { Request, Response } from "express";
import { sendSuccessResponse } from "@/lib/api-response";
import type {
  SignInInput,
  SignUpInput,
  VerifyEmailInput,
} from "@/modules/auth/auth.schema";
import {
  signInService,
  signUpService,
  verifyEmailService,
} from "@/modules/auth/auth.service";
import { setRefreshCookie } from "@/utils/cookies";

export const signUpController = async (
  req: Request<unknown, unknown, SignUpInput>,
  res: Response,
) => {
  const user = await signUpService(req.body);
  return sendSuccessResponse(res, { user }, 201);
};

export const verifyEmailController = async (
  req: Request<unknown, unknown, VerifyEmailInput>,
  res: Response,
) => {
  const { user, accessToken, refreshToken } = await verifyEmailService(
    req.body.token,
    {
      userAgent: req.get("user-agent"),
      ip: req.ip,
    },
  );
  setRefreshCookie(res, refreshToken);
  return sendSuccessResponse(res, { user, accessToken });
};

export const signInController = async (
  req: Request<unknown, unknown, SignInInput>,
  res: Response,
) => {
  const { user, accessToken, refreshToken } = await signInService(req.body, {
    userAgent: req.get("user-agent"),
    ip: req.ip,
  });
  setRefreshCookie(res, refreshToken);
  return sendSuccessResponse(res, { user, accessToken });
};

export const resendVerificationEmailController = (
  _req: Request,
  res: Response,
) => {
  return res.status(200).json({
    message: "Resend verification email request controller",
  });
};

export const refreshTokenController = (_req: Request, res: Response) => {
  return res.status(200).json({
    message: "Refresh token request controller",
  });
};

export const signOutController = (_req: Request, res: Response) => {
  return res.status(204).send();
};

export const requestResetPasswordController = (
  _req: Request,
  res: Response,
) => {
  return res.status(200).json({
    message: "Request reset password controller",
  });
};

export const resetPasswordController = (_req: Request, res: Response) => {
  return res.status(200).json({
    message: "Reset password controller",
  });
};
