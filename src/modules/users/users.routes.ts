import { Router } from "express";
import {
  avatarUploadLimiter,
  sensitiveActionLimiter,
} from "@/middlewares/rate-limit";
import { requireAuth } from "@/middlewares/require-auth";
import { uploadImage } from "@/middlewares/upload-image";
import { validate } from "@/middlewares/validate";
import {
  changePasswordController,
  deleteMeController,
  getMeController,
  getSettingsController,
  removeAvatarController,
  updateAvatarController,
  updateMeController,
  updateSettingsController,
} from "@/modules/users/users.controller";
import {
  changePasswordSchema,
  deleteAccountSchema,
  updateProfileSchema,
  updateSettingsSchema,
} from "@/modules/users/users.schema";

const router = Router();

router.use(requireAuth);

router.get("/me", getMeController);
router.patch(
  "/me",
  validate({ body: updateProfileSchema }),
  updateMeController,
);
router.delete(
  "/me",
  sensitiveActionLimiter,
  validate({ body: deleteAccountSchema }),
  deleteMeController,
);

router.put(
  "/me/avatar",
  avatarUploadLimiter,
  uploadImage("avatar"),
  updateAvatarController,
);
router.delete("/me/avatar", removeAvatarController);

router.get("/me/settings", getSettingsController);
router.patch(
  "/me/settings",
  validate({ body: updateSettingsSchema }),
  updateSettingsController,
);

router.patch(
  "/me/password",
  sensitiveActionLimiter,
  validate({ body: changePasswordSchema }),
  changePasswordController,
);

export default router;
