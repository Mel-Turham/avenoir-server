import type { Request, Response } from "express";
import type { z } from "zod";
import { appUrl, env, isProd } from "@/config/env";
import { sendSuccessResponse } from "@/lib/api-response";
import { HttpError } from "@/lib/http-error";
import { OAUTH_COOKIE, OAUTH_COOKIE_PATH } from "@/modules/auth/auth.constant";
import {
  oauthCookieSchema,
  type RequestResetPasswordInput,
  type ResendVerificationInput,
  type ResetPasswordInput,
  type SignInInput,
  type SignUpInput,
  type VerifyEmailInput,
  type VerifyResetCodeInput,
} from "@/modules/auth/auth.schema";
import {
  buildGoogleAuthUrl,
  googleSignInService,
  refreshSessionService,
  requestResetPasswordService,
  resendVerificationEmailService,
  resetPasswordService,
  revokeSessionByToken,
  signInService,
  signUpService,
  verifyEmailService,
  verifyResetCodeService,
} from "@/modules/auth/auth.service";
import {
  generateCodeChallenge,
  generateCodeVerifier,
  generateToken,
} from "@/utils";
import {
  clearRefreshCookie,
  REFRESH_COOKIE,
  setRefreshCookie,
} from "@/utils/cookies";
import { safeEqual } from "@/utils/otp";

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

export const refreshTokenController = async (req: Request, res: Response) => {
  const token: unknown = req.cookies?.[REFRESH_COOKIE];
  if (typeof token !== "string" || !token) {
    throw new HttpError(401, "Session invalide ou expirée");
  }
  try {
    const { user, accessToken, refreshToken } = await refreshSessionService(
      token,
      {
        userAgent: req.get("user-agent"),
        ip: req.ip,
      },
    );
    setRefreshCookie(res, refreshToken);
    return sendSuccessResponse(res, { user, accessToken });
  } catch (err) {
    if (err instanceof HttpError && err.statusCode === 401) {
      clearRefreshCookie(res);
    }
    throw err;
  }
};
export const resendVerificationEmailController = async (
  req: Request<unknown, unknown, ResendVerificationInput>,
  res: Response,
) => {
  await resendVerificationEmailService(req.body);
  return sendSuccessResponse(res, { message: "Email de vérification envoyé" });
};

export const signOutController = async (req: Request, res: Response) => {
  const token: unknown = req.cookies?.[REFRESH_COOKIE];

  try {
    if (typeof token === "string" && token) {
      await revokeSessionByToken(token);
    }
  } finally {
    clearRefreshCookie(res);
  }
  return res.status(204).send();
};

export const requestResetPasswordController = async (
  req: Request<unknown, unknown, RequestResetPasswordInput>,
  res: Response,
) => {
  await requestResetPasswordService(req.body);
  return sendSuccessResponse(res, { message: "Password reset request sent" });
};

export const verifyResetCodeController = async (
  req: Request<unknown, unknown, VerifyResetCodeInput>,
  res: Response,
) => {
  const { resetToken } = await verifyResetCodeService(req.body);
  return sendSuccessResponse(res, { resetToken });
};

export const resetPasswordController = async (
  req: Request<unknown, unknown, ResetPasswordInput>,
  res: Response,
) => {
  await resetPasswordService(req.body);
  return sendSuccessResponse(res, {
    message: "Mot de passe modifié. Vous pouvez vous connecter.",
  });
};

// AUTH GOOGLE CONTROLLERS
export const googleRedirectController = async (
  _req: Request,
  res: Response,
) => {
  const state = generateToken();
  const nonce = generateToken();
  const codeVerifier = generateCodeVerifier();

  res.cookie(OAUTH_COOKIE, JSON.stringify({ state, nonce, codeVerifier }), {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: OAUTH_COOKIE_PATH,
    maxAge: 10 * 60 * 1000,
  });
  res.redirect(
    buildGoogleAuthUrl({
      state,
      nonce,
      codeChallenge: generateCodeChallenge(codeVerifier),
    }),
  );
};

export const googleCallbackController = async (req: Request, res: Response) => {
  const fail = (raison: string) => {
    res.clearCookie(OAUTH_COOKIE, {
      path: OAUTH_COOKIE_PATH,
    });
    return res.redirect(`${appUrl}/login?error=${raison}`);
  };

  const { code, state, error } = req.query;
  if (error) return fail("google_denied");
  let stored: z.infer<typeof oauthCookieSchema>;

  try {
    stored = oauthCookieSchema.parse(JSON.parse(req.cookies?.[OAUTH_COOKIE]));
  } catch {
    return fail("google_expired");
  }
  if (
    typeof code !== "string" ||
    typeof state !== "string" ||
    !safeEqual(state, stored.state)
  ) {
    return fail("google_invalid_state");
  }

  try {
    const { refreshToken } = await googleSignInService(
      {
        code,
        codeVerifier: stored.codeVerifier,
        nonce: stored.nonce,
      },
      {
        userAgent: req.get("user-agent"),
        ip: req.ip,
      },
    );
    res.clearCookie(OAUTH_COOKIE, {
      path: OAUTH_COOKIE_PATH,
    });
    setRefreshCookie(res, refreshToken);
    return res.redirect(`${appUrl}/auth/callback`);
  } catch (error) {
    req.log.error({ error }, "Google sign-in failed");
    return fail("google_failed");
  }
};
