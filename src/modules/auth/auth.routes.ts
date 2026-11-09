import { Router } from "express";
import {
  emailSendIpLimiter,
  emailSendLimiter,
  signInLimiter,
  signUpLimiter,
  tokenLimiter,
  verifyCodeLimiter,
} from "@/middlewares/rate-limit";
import { validate } from "@/middlewares/validate";
import {
  googleCallbackController,
  googleRedirectController,
  refreshTokenController,
  requestResetPasswordController,
  resendVerificationEmailController,
  resetPasswordController,
  signInController,
  signOutController,
  signUpController,
  verifyEmailController,
  verifyResetCodeController,
} from "@/modules/auth/auth.controller";
import {
  requestResetPasswordSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  signInSchema,
  signUpSchema,
  verifyEmailSchema,
  verifyResetCodeSchema,
} from "@/modules/auth/auth.schema";

const router = Router();

router.post(
  "/signup",
  signUpLimiter,
  validate({ body: signUpSchema }),
  signUpController,
);
router.post(
  "/signin",
  signInLimiter,
  validate({ body: signInSchema }),
  signInController,
);

router.post(
  "/verify-email",
  tokenLimiter,
  validate({ body: verifyEmailSchema }),
  verifyEmailController,
);
router.post(
  "/resend-verification-email",
  emailSendIpLimiter,
  emailSendLimiter,
  validate({ body: resendVerificationSchema }),
  resendVerificationEmailController,
);

router.post(
  "/request-reset-password",
  emailSendIpLimiter,
  emailSendLimiter,
  validate({ body: requestResetPasswordSchema }),
  requestResetPasswordController,
);
router.post(
  "/verify-reset-code",
  verifyCodeLimiter,
  validate({ body: verifyResetCodeSchema }),
  verifyResetCodeController,
);
router.post(
  "/reset-password",
  tokenLimiter,
  validate({ body: resetPasswordSchema }),
  resetPasswordController,
);

router.post("/refresh-token", refreshTokenController);
router.post("/signout", signOutController);
router.get("/google", tokenLimiter, googleRedirectController);
router.get("/google/callback", tokenLimiter, googleCallbackController);

export default router;
