import { and, eq, lt } from "drizzle-orm";
import { db } from "@/config/db";
import { openSecret, sealSecret } from "@/lib/secret-box";
import { oauthStates } from "@/models";
import { generateCodeChallenge, generateCodeVerifier, generateToken, hashToken } from "@/utils";

export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export type OauthProvider = (typeof oauthStates.provider.enumValues)[number];
export type OauthPurpose = (typeof oauthStates.purpose.enumValues)[number];

export type CallbackFailure =
  | "denied"
  | "expired"
  | "invalid_state"
  | "missing_scopes"
  | "too_many_accounts"
  | "already_connected"
  | "failed";

export class CallbackError extends Error {
  constructor(
    public readonly reason: CallbackFailure,
    public readonly purpose?: OauthPurpose,
  ) {
    super(reason);
  }
}

export const createOauthState = async (userId: string, provider: OauthProvider, purpose: OauthPurpose) => {
  await db.delete(oauthStates).where(lt(oauthStates.expiresAt, new Date()));
  const state = generateToken();
  const binding = generateToken();
  const verifier = generateCodeVerifier();
  await db.insert(oauthStates).values({
    stateHash: hashToken(state),
    bindingHash: hashToken(binding),
    userId,
    provider,
    purpose,
    codeVerifier: sealSecret(verifier),
    expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS),
  });
  return {
    state,
    binding,
    codeChallenge: generateCodeChallenge(verifier),
    ttlMs: OAUTH_STATE_TTL_MS,
  };
};

export const consumeOauthState = async (input: {
  state: string;
  binding: string | undefined;
  provider: OauthProvider;
}) => {
  const [stored] = await db
    .delete(oauthStates)
    .where(and(eq(oauthStates.stateHash, hashToken(input.state)), eq(oauthStates.provider, input.provider)))
    .returning();
  if (!stored) throw new CallbackError("invalid_state");
  if (stored.expiresAt < new Date()) throw new CallbackError("expired");
  if (!input.binding || hashToken(input.binding) !== stored.bindingHash) {
    throw new CallbackError("invalid_state");
  }
  return { userId: stored.userId, codeVerifier: openSecret(stored.codeVerifier), purpose: stored.purpose };
};

export const purgeExpiredOauthStates = () =>
  db.delete(oauthStates).where(lt(oauthStates.expiresAt, new Date()));
