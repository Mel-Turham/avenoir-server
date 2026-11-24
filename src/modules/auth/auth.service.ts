import { fetch } from "bun";
import { and, desc, eq, gt, isNull, lt, ne, sql } from "drizzle-orm";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { db } from "@/config/db";
import { env } from "@/config/env";
import { HttpError } from "@/lib/http-error";
import { locateIp } from "@/lib/geoip";
import { logger } from "@/lib/logger";
import { markSessionsRevoked } from "@/lib/session-revocation";
import { emailVerificationTokens, sessions, users } from "@/models";
import { passwordResets } from "@/models/password-resets.model";
import {
  CODE_TTL_MS,
  MAX_ATTEMPTS,
  REFRESH_TTL_MS,
  RESEND_COOLDOWN_MS,
  REUSE_GRACE_MS,
} from "@/modules/auth/auth.constant";
import {
  claimsSchema,
  type RequestResetPasswordInput,
  type ResendVerificationInput,
  type ResetPasswordInput,
  type SignInInput,
  type SignUpInput,
  tokenResponseSchema,
  type VerifyResetCodeInput,
} from "@/modules/auth/auth.schema";
import {
  sendPasswordChangeEmail,
  sendResetCodeEmail,
  sendVerificationEmail,
  sendWelcomeEmail,
} from "@/modules/auth/emails";
import {
  generateToken,
  hashPassword,
  hashToken,
  signAccessToken,
  verifyPassword,
} from "@/utils";
import { generateOtp, hashOtp, safeEqual } from "@/utils/otp";
import { toPublicUser } from "@/modules/users/users.mapper";
import { createPersonalWorkspace } from "@/modules/workspaces/personal-workspace";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type SessionMeta = {
  userAgent?: string;
  ip?: string;
};

// creation de la session

export const createSession = async (
  tx: typeof db | Tx,
  userId: string,
  meta: SessionMeta,
  signedInAt?: Date,
) => {
  const refreshToken = generateToken();
  const location = await locateIp(meta.ip);
  const [session] = await tx
    .insert(sessions)
    .values({
      userId,
      refreshTokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
      userAgent: meta.userAgent,
      ip: meta.ip,
      city: location?.city,
      region: location?.region,
      country: location?.country,
      signedInAt,
    })
    .returning({ id: sessions.id });
  if (!session) throw new HttpError(500, "Impossible d'ouvrir la session");
  const accessToken = await signAccessToken(userId, session.id);
  return {
    sessionId: session.id,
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
        color: users.color,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      });
    if (!user) throw new HttpError(500, "Erreur lors de l'inscription");
    await createPersonalWorkspace(tx, user);
    const token = await createVerificationToken(tx, user.id);
    return { user, token };
  });

  await sendVerificationEmail(user.email, token, user.name).catch((err) => {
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
  const result = await db.transaction(async (tx) => {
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

    // Verrouille la ligne pour savoir si c'est la 1ère vérification
    const [previous] = await tx
      .select({ emailVerified: users.emailVerified })
      .from(users)
      .where(eq(users.id, consumed.userId))
      .for("update");
    if (!previous) throw new HttpError(404, "Utilisateur non trouvé");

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
      isFirstVerification: !previous.emailVerified,
    };
  });

  // Hors transaction : on ne garde pas une connexion DB pendant un appel réseau,
  // et on n'envoie rien si la transaction a échoué.
  // Pas de mail si l'email était déjà vérifié (ex: lié via Google entre-temps).
  const { isFirstVerification, ...rest } = result;
  if (isFirstVerification) {
    await sendWelcomeEmail(rest.user.email, rest.user.name).catch((err) =>
      logger.error({ err }, "Failed to send welcome email"),
    );
  }
  return rest;
};

// connexion de l'utilisateur

const INVALID_CREDENTIALS = "Email ou mot de passe incorrect";

let dummyHash: Promise<string> | undefined;

const getDummyHash = () => (dummyHash ??= hashPassword("dummy-password"));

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

// REFRESH TOKEN

export const revokeUserSessions = async (
  tx: typeof db | Tx,
  userId: string,
  exceptSessionId?: string,
) => {
  const revoked = await tx
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(sessions.userId, userId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, new Date()),
        exceptSessionId ? ne(sessions.id, exceptSessionId) : undefined,
      ),
    )
    .returning({ id: sessions.id });
  return revoked.map((session) => session.id);
};

export const revokeAllUserSessions = async (userId: string) => {
  const ids = await revokeUserSessions(db, userId);
  markSessionsRevoked(userId, ids);
  return ids;
};

export const revokeSessionByToken = async (refreshToken: string) => {
  const [revoked] = await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(sessions.refreshTokenHash, hashToken(refreshToken)),
        isNull(sessions.revokedAt),
      ),
    )
    .returning({ id: sessions.id, userId: sessions.userId });
  if (revoked) markSessionsRevoked(revoked.userId, [revoked.id]);
};

const handlePossibleReuse = async (refreshToken: string) => {
  const session = await db.query.sessions.findFirst({
    where: eq(sessions.refreshTokenHash, hashToken(refreshToken)),
    columns: { userId: true, rotatedAt: true, expiresAt: true },
  });

  if (!session?.rotatedAt || session.expiresAt < new Date()) return;

  if (Date.now() - session.rotatedAt.getTime() < REUSE_GRACE_MS) return;

  await revokeAllUserSessions(session.userId);
};

export const refreshSessionService = async (
  refreshToken: string,
  meta: SessionMeta,
) => {
  const result = await db.transaction(async (tx) => {
    const now = new Date();
    const [consumed] = await tx
      .update(sessions)
      .set({
        revokedAt: now,
        rotatedAt: now,
      })
      .where(
        and(
          eq(sessions.refreshTokenHash, hashToken(refreshToken)),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, new Date()),
        ),
      )
      .returning({ userId: sessions.userId, signedInAt: sessions.signedInAt });

    if (!consumed) return;
    const user = await tx.query.users.findFirst({
      where: eq(users.id, consumed.userId),
    });
    if (!user?.emailVerified) return null;

    const tokens = await createSession(
      tx,
      user.id,
      meta,
      consumed.signedInAt,
    );
    return {
      user: toPublicUser(user),
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  });

  if (!result) {
    await handlePossibleReuse(refreshToken);
    throw new HttpError(401, "Session invalide ou expirée");
  }

  return result;
};

// RESET PASSWORD

// DEMANDE DU CODE DE RESET PASSWORD

const INVALID_CODE = "Code invalide ou expiré";

export const requestResetPasswordService = async ({
  email,
}: RequestResetPasswordInput) => {
  const user = await db.query.users.findFirst({
    where: eq(users.email, email),
    columns: { id: true, email: true, name: true },
  });

  if (!user) return;

  const code = generateOtp();

  await db.transaction(async (tx) => {
    await tx
      .update(passwordResets)
      .set({
        usedAt: new Date(),
      })
      .where(
        and(eq(passwordResets.userId, user.id), isNull(passwordResets.usedAt)),
      );
    await tx.insert(passwordResets).values({
      userId: user.id,
      codeHash: hashOtp(user.id, code),
      expiresAt: new Date(Date.now() + CODE_TTL_MS),
    });
  });

  await sendResetCodeEmail(user.email, code, user.name).catch((err) => {
    logger.error({ err }, "Failed to send reset code email");
  });
};

export const verifyResetCodeService = async ({
  email,
  code,
}: VerifyResetCodeInput) => {
  const user = await db.query.users.findFirst({
    where: eq(users.email, email),
    columns: { id: true },
  });
  if (!user) throw new HttpError(400, INVALID_CODE);

  const reset = await db.query.passwordResets.findFirst({
    where: and(
      eq(passwordResets.userId, user.id),
      isNull(passwordResets.usedAt),
      gt(passwordResets.expiresAt, new Date()),
    ),
    orderBy: desc(passwordResets.createdAt),
    columns: { id: true, codeHash: true },
  });
  if (!reset) throw new HttpError(400, INVALID_CODE);
  const [attempt] = await db
    .update(passwordResets)
    .set({
      attempts: sql`${passwordResets.attempts} + 1`,
    })
    .where(
      and(
        eq(passwordResets.id, reset.id),
        lt(passwordResets.attempts, MAX_ATTEMPTS),
      ),
    )
    .returning({
      id: passwordResets.id,
    });

  if (!attempt) throw new HttpError(400, INVALID_CODE);

  if (!safeEqual(hashOtp(user.id, code), reset.codeHash)) {
    throw new HttpError(400, INVALID_CODE);
  }

  const resetToken = generateToken();
  const [updated] = await db
    .update(passwordResets)
    .set({
      resetTokenHash: hashToken(resetToken),
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    })
    .where(
      and(
        eq(passwordResets.id, reset.id),
        isNull(passwordResets.resetTokenHash),
        isNull(passwordResets.usedAt),
      ),
    )
    .returning({
      id: passwordResets.id,
    });

  if (!updated) throw new HttpError(400, INVALID_CODE);

  return { resetToken };
};

export const resetPasswordService = async ({
  resetToken,
  password,
  timeZone,
}: ResetPasswordInput) => {
  const passwordHash = await hashPassword(password);

  const { isFirstVerification, revokedIds, ...user } = await db.transaction(async (tx) => {
    const [consumed] = await tx
      .update(passwordResets)
      .set({
        usedAt: new Date(),
      })
      .where(
        and(
          eq(passwordResets.resetTokenHash, hashToken(resetToken)),
          isNull(passwordResets.usedAt),
          gt(passwordResets.expiresAt, new Date()),
        ),
      )
      .returning({
        userId: passwordResets.userId,
      });

    if (!consumed) throw new HttpError(400, INVALID_CODE);

    // Verrouille la ligne pour savoir si l'email était déjà vérifié
    const [previous] = await tx
      .select({ emailVerified: users.emailVerified })
      .from(users)
      .where(eq(users.id, consumed.userId))
      .for("update");
    if (!previous) throw new HttpError(400, "Utilisateur non trouvé");

    const [user] = await tx
      .update(users)
      .set({
        passwordHash,
        emailVerified: true,
      })
      .where(eq(users.id, consumed.userId))
      .returning({
        userId: users.id,
        email: users.email,
        name: users.name,
        updatedAt: users.updatedAt,
      });

    if (!user) throw new HttpError(400, "Utilisateur non trouvé");

    const revokedIds = await revokeUserSessions(tx, user.userId);
    return {
      ...user,
      revokedIds,
      isFirstVerification: !previous.emailVerified,
    };
  });
  markSessionsRevoked(user.userId, revokedIds);

  if (isFirstVerification) {
    await sendWelcomeEmail(user.email, user.name).catch((err) => {
      logger.error({ err }, "Failed to send welcome email");
    });
  }
  await sendPasswordChangeEmail(
    user.email,
    user.name,
    user.updatedAt,
    timeZone,
  ).catch((err) => {
    logger.error({ err }, "Failed to send password change email");
  });
};

export const resendVerificationEmailService = async ({
  email,
}: ResendVerificationInput) => {
  const user = await db.query.users.findFirst({
    where: eq(users.email, email),
    columns: { id: true, email: true, emailVerified: true, name: true },
  });

  if (!user || user.emailVerified) return;

  const last = await db.query.emailVerificationTokens.findFirst({
    where: eq(emailVerificationTokens.userId, user.id),
    orderBy: desc(emailVerificationTokens.createdAt),
    columns: { createdAt: true },
  });
  if (last && Date.now() - last.createdAt.getTime() < RESEND_COOLDOWN_MS)
    return;

  const token = await db.transaction(async (tx) => {
    await tx
      .update(emailVerificationTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(emailVerificationTokens.userId, user.id),
          isNull(emailVerificationTokens.usedAt),
        ),
      );
    return createVerificationToken(tx, user.id);
  });

  await sendVerificationEmail(user.email, token, user?.name).catch((err) =>
    logger.error({ err }, "Failed to send verification email"),
  );
};

// GOOGLE SERVICE

export const buildGoogleAuthUrl = (params: {
  state: string;
  nonce: string;
  codeChallenge: string;
}) => {
  const url = new URL(env.GOOGLE_AUTH_URL);
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    response_type: "code",
    scope: "openid email profile",
    state: params.state,
    nonce: params.nonce,
    code_challenge: params.codeChallenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return url.toString();
};

const exchangeCodeForToken = async (code: string, codeVerifier: string) => {
  const res = await fetch(env.GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: env.GOOGLE_REDIRECT_URI,
      grant_type: "authorization_code",
      code_verifier: codeVerifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok)
    throw new HttpError(502, "Échec de l'échange de code pour le token");

  const data = await res.json();

  return tokenResponseSchema.parse(data);
};
const GOOGLE_JWKS = createRemoteJWKSet(new URL(env.GOOGLE_JWKS_URL));

const verifyToken = async (idToken: string, expectedNonce: string) => {
  const { payload } = await jwtVerify(idToken, GOOGLE_JWKS, {
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    audience: env.GOOGLE_CLIENT_ID,
  });
  const claims = claimsSchema.parse(payload);
  if (claims.nonce !== expectedNonce)
    throw new HttpError(401, "Nonce invalide");
  return claims;
};

export const googleSignInService = async (
  input: { code: string; codeVerifier: string; nonce: string },
  meta: SessionMeta,
) => {
  const { id_token } = await exchangeCodeForToken(
    input.code,
    input.codeVerifier,
  );
  const profile = await verifyToken(id_token, input.nonce);

  if (!profile.email_verified)
    throw new HttpError(401, "L'email de ce compte Google n'est pas vérifié");

  const email = profile.email.toLocaleLowerCase();

  const { user, shouldSendWelcome } = await db.transaction(async (tx) => {
    const byGoogle = await tx.query.users.findFirst({
      where: eq(users.googleId, profile.sub),
    });
    if (byGoogle) return { user: byGoogle, shouldSendWelcome: false };

    const byEmail = await tx.query.users.findFirst({
      where: eq(users.email, email),
    });
    if (byEmail) {
      const [linked] = await tx
        .update(users)
        .set({
          googleId: profile.sub,
          emailVerified: true,
          userAvatar: byEmail.userAvatar ?? profile.picture ?? null,
          name: byEmail.name ?? profile.name ?? null,
          ...(byEmail.emailVerified ? {} : { passwordHash: null }),
        })
        .where(eq(users.id, byEmail.id))
        .returning();
      return { user: linked, shouldSendWelcome: !byEmail.emailVerified };
    }
    const [created] = await tx
      .insert(users)
      .values({
        googleId: profile.sub,
        email: email,
        emailVerified: true,
        userAvatar: profile.picture ?? null,
        name: profile.name ?? null,
      })
      .returning();
    if (created) await createPersonalWorkspace(tx, created);
    return { user: created, shouldSendWelcome: true };
  });

  if (!user) throw new HttpError(500, "Failed to create user");
  const { refreshToken } = await createSession(db, user.id, meta);

  if (shouldSendWelcome) {
    await sendWelcomeEmail(user.email, user.name).catch((err) => {
      logger.error({ err }, "Failed to send welcome email");
    });
  }
  return { user: toPublicUser(user), refreshToken };
};
