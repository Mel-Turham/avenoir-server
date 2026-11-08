import { Router } from "express";
import {
  emailLimiter,
  signInLimiter,
  signUpLimiter,
} from "@/middlewares/rate-limit";
import { validate } from "@/middlewares/validate";
import {
  refreshTokenController,
  requestResetPasswordController,
  resendVerificationEmailController,
  resetPasswordController,
  signInController,
  signOutController,
  signUpController,
  verifyEmailController,
} from "@/modules/auth/auth.controller";
import {
  signInSchema,
  signUpSchema,
  verifyEmailSchema,
} from "@/modules/auth/auth.schema";

const router = Router();

router.post(
  "/signin",
  validate({ body: signInSchema }),
  signInLimiter,
  signInController,
);
router.post(
  "/signup",
  signUpLimiter,
  validate({ body: signUpSchema }),
  signUpController,
);
router.post(
  "/verify-email",
  emailLimiter,
  validate({ body: verifyEmailSchema }),
  verifyEmailController,
);
router.post("/refresh-token", refreshTokenController);
router.post("/signout", signOutController);
router.post("/request-reset-password", requestResetPasswordController);
router.post("/resend-verification-email", resendVerificationEmailController);
router.post("/reset-password", resetPasswordController);

export default router;
