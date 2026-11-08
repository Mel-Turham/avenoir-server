import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/config/db";
import { HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import { emailVerificationTokens, sessions, users } from "@/models";
import { REFRESH_TTL_MS } from "@/modules/auth/auth.constant";
import type { SignInInput, SignUpInput } from "@/modules/auth/auth.schema";
import {
  generateToken,
  hashPassword,
  hashToken,
  sendVerificationEmail,
  signAccessToken,
  verifyPassword,
} from "@/utils";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type SessionMeta = {
  userAgent?: string;
  ip?: string;
};

export const toPublicUser = (user: typeof users.$inferSelect) => {
  return {
    id: user.id,
    email: user.email,
    emailVerified: user.emailVerified,
    name: user.name,
    username: user.username,
    userAvatar: user.userAvatar,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
};

// creation de la session

const createSession = async (
  tx: typeof db | Tx,
  userId: string,
  meta: SessionMeta,
) => {
  const refreshToken = generateToken();
  await tx.insert(sessions).values({
    userId,
    refreshTokenHash: hashToken(refreshToken),
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    userAgent: meta.userAgent,
    ip: meta.ip,
  });
  const accessToken = await signAccessToken(userId);
  return {
    accessToken,
    refreshToken,
  };
};

// création d'un utilisateur
export const signUpService = async (input: SignUpInput) => {
  const existing = await db.query.users.findFirst({
    where: eq(users.email, input.email),
    columns: {
      id: true,
    },
  });

  if (existing) throw new HttpError(409, "Cet email est déjà utilisé");

  const passwordHash = await hashPassword(input.password);

  const { user, token } = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        email: input.email,
        passwordHash,
      })
      .returning({
        id: users.id,
        email: users.email,
        emailVerified: users.emailVerified,
        name: users.name,
        username: users.username,
        userAvatar: users.userAvatar,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      });
    if (!user) throw new HttpError(500, "Erreur lors de l'inscription");
    const token = await createVerificationToken(tx, user.id);
    return { user, token };
  });

  await sendVerificationEmail(user.email, token).catch((err) => {
    logger.error({ err }, "Erreur lors de l'envoi du mail de vérification");
  });
  return user;
};

// création d'un token de vérification
export const createVerificationToken = async (
  tx: typeof db | Tx,
  userId: string,
) => {
  const token = generateToken();
  await tx.insert(emailVerificationTokens).values({
    userId,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
  return token;
};

//  vérification de l'email
export const verifyEmailService = async (token: string, meta: SessionMeta) => {
  return db.transaction(async (tx) => {
    const [consumed] = await tx
      .update(emailVerificationTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(emailVerificationTokens.tokenHash, hashToken(token)),
          isNull(emailVerificationTokens.usedAt),
          gt(emailVerificationTokens.expiresAt, new Date()),
        ),
      )
      .returning({
        userId: emailVerificationTokens.userId,
      });

    if (!consumed)
      throw new HttpError(400, "Lien de vérification invalide ou expiré");
    const [user] = await tx
      .update(users)
      .set({ emailVerified: true })
      .where(eq(users.id, consumed.userId))
      .returning({
        id: users.id,
        email: users.email,
        emailVerified: users.emailVerified,
        name: users.name,
        username: users.username,
        userAvatar: users.userAvatar,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      });

    if (!user) throw new HttpError(404, "Utilisateur non trouvé");

    const { accessToken, refreshToken } = await createSession(
      tx,
      user.id,
      meta,
    );

    return {
      user,
      accessToken,
      refreshToken,
    };
  });
};

// connexion de l'utilisateur

const INVALID_CREDENTIALS = "Email ou mot de passe incorrect";

let dummyHash: Promise<string> | undefined;

const getDummyHash = () => (dummyHash ??= hashPassword("dymmy-password"));

export const signInService = async (input: SignInInput, meta: SessionMeta) => {
  const user = await db.query.users.findFirst({
    where: eq(users.email, input.email),
  });

  const hash = user?.passwordHash ?? (await getDummyHash());

  const isValid = await verifyPassword(input.password, hash);

  if (!user?.passwordHash || !isValid)
    throw new HttpError(401, INVALID_CREDENTIALS);

  if (!user.emailVerified) throw new HttpError(403, "Email non vérifié");

  const { accessToken, refreshToken } = await createSession(db, user.id, meta);

  return {
    user: toPublicUser(user),
    accessToken,
    refreshToken,
  };
};
