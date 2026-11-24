import { eq } from "drizzle-orm";
import { db } from "@/config/db";
import { deleteAvatar, uploadAvatar } from "@/lib/cloudinary";
import { HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import { markSessionsRevoked } from "@/lib/session-revocation";
import { userSettings, users } from "@/models";
import {
  createSession,
  revokeUserSessions,
  type SessionMeta,
} from "@/modules/auth/auth.service";
import { sendPasswordChangeEmail } from "@/modules/auth/emails";
import { toPublicSettings, toPublicUser } from "@/modules/users/users.mapper";
import { deleteOwnedWorkspaceImages } from "@/modules/workspaces/workspaces.service";
import type {
  ChangePasswordInput,
  DeleteAccountInput,
  UpdateProfileInput,
  UpdateSettingsInput,
} from "@/modules/users/users.schema";
import { hashPassword, verifyPassword } from "@/utils";

const WRONG_PASSWORD = "Mot de passe incorrect";

const isUniqueViolation = (err: unknown) => {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
};

const findUserOrThrow = async (userId: string) => {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) throw new HttpError(401, "Session invalide ou expirée");
  return user;
};

const getOrCreateSettings = async (userId: string) => {
  const existing = await db.query.userSettings.findFirst({
    where: eq(userSettings.userId, userId),
  });
  if (existing) return existing;

  const [created] = await db
    .insert(userSettings)
    .values({ userId })
    .onConflictDoNothing()
    .returning();
  if (created) return created;

  const settings = await db.query.userSettings.findFirst({
    where: eq(userSettings.userId, userId),
  });
  if (!settings) throw new HttpError(500, "Préférences introuvables");
  return settings;
};

export const getMeService = async (userId: string) => {
  const user = await findUserOrThrow(userId);
  const settings = await getOrCreateSettings(userId);
  return {
    user: toPublicUser(user),
    settings: toPublicSettings(settings),
  };
};

export const updateProfileService = async (
  userId: string,
  { workHours, ...fields }: UpdateProfileInput,
) => {
  try {
    const [user] = await db
      .update(users)
      .set({
        ...fields,
        ...(workHours && {
          workStartHour: workHours[0],
          workEndHour: workHours[1],
        }),
      })
      .where(eq(users.id, userId))
      .returning();
    if (!user) throw new HttpError(401, "Session invalide ou expirée");
    return toPublicUser(user);
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new HttpError(409, "Ce nom d'utilisateur est déjà pris");
    }
    throw err;
  }
};

export const getSettingsService = async (userId: string) => {
  await findUserOrThrow(userId);
  return toPublicSettings(await getOrCreateSettings(userId));
};

export const updateSettingsService = async (
  userId: string,
  input: UpdateSettingsInput,
) => {
  await findUserOrThrow(userId);
  const [settings] = await db
    .insert(userSettings)
    .values({ userId, ...input })
    .onConflictDoUpdate({ target: userSettings.userId, set: input })
    .returning();
  if (!settings) throw new HttpError(500, "Préférences introuvables");
  return toPublicSettings(settings);
};

export const changePasswordService = async (
  userId: string,
  { currentPassword, newPassword }: ChangePasswordInput,
  meta: SessionMeta,
) => {
  const user = await findUserOrThrow(userId);

  if (user.passwordHash) {
    const valid =
      currentPassword !== undefined &&
      (await verifyPassword(currentPassword, user.passwordHash));
    if (!valid) throw new HttpError(400, WRONG_PASSWORD);
  }

  const passwordHash = await hashPassword(newPassword);

  const { session, updatedAt, revokedIds } = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(users)
      .set({ passwordHash })
      .where(eq(users.id, userId))
      .returning({ updatedAt: users.updatedAt });
    if (!updated) throw new HttpError(401, "Session invalide ou expirée");

    const revokedIds = await revokeUserSessions(tx, userId);
    const session = await createSession(tx, userId, meta);
    return { session, updatedAt: updated.updatedAt, revokedIds };
  });
  markSessionsRevoked(userId, revokedIds);

  await sendPasswordChangeEmail(
    user.email,
    user.name,
    updatedAt,
    user.timezone,
  ).catch((err) => {
    logger.error({ err }, "Failed to send password change email");
  });

  return session;
};

export const deleteAccountService = async (
  userId: string,
  { password }: DeleteAccountInput,
) => {
  const user = await findUserOrThrow(userId);

  if (user.passwordHash) {
    const valid =
      password !== undefined &&
      (await verifyPassword(password, user.passwordHash));
    if (!valid) throw new HttpError(400, WRONG_PASSWORD);
  }

  await deleteOwnedWorkspaceImages(userId);

  await db.delete(users).where(eq(users.id, userId));

  await deleteAvatar(userId).catch((err) => {
    logger.error({ err }, "Failed to delete avatar");
  });
};

export const updateAvatarService = async (userId: string, buffer: Buffer) => {
  await findUserOrThrow(userId);

  const uploaded = await uploadAvatar(userId, buffer).catch((err) => {
    logger.error({ err }, "Failed to upload avatar");
    throw new HttpError(502, "Impossible d'enregistrer la photo, réessayez.");
  });

  const [user] = await db
    .update(users)
    .set({ userAvatar: uploaded.secure_url })
    .where(eq(users.id, userId))
    .returning();
  if (!user) throw new HttpError(401, "Session invalide ou expirée");
  return toPublicUser(user);
};

export const removeAvatarService = async (userId: string) => {
  const [user] = await db
    .update(users)
    .set({ userAvatar: null })
    .where(eq(users.id, userId))
    .returning();
  if (!user) throw new HttpError(401, "Session invalide ou expirée");

  await deleteAvatar(userId).catch((err) => {
    logger.error({ err }, "Failed to delete avatar");
  });
  return toPublicUser(user);
};
