import { eq } from "drizzle-orm";
import { db } from "@/config/db";
import { logger } from "@/lib/logger";
import { sealSecret } from "@/lib/secret-box";
import { mailAccounts } from "@/models";
import { CallbackError, consumeOauthState, createOauthState } from "@/modules/integrations/oauth-state";
import {
  buildOutlookAuthUrl,
  exchangeOutlookCode,
  OutlookApiError,
  outlookMailEnabled,
  outlookWebhookEnabled,
} from "@/modules/integrations/outlook/outlook.client";
import { assertOutlookEnabled, findMailAccount } from "@/modules/mail/mail.account";
import { deleteMailSubscription, startMailRealtime } from "@/modules/mail/mail.realtime";

export const outlookStatusService = async (userId: string) => {
  const account = await findMailAccount(userId);
  return {
    available: outlookMailEnabled,
    connected: Boolean(account),
    ...(account
      ? {
          accountEmail: account.accountEmail,
          status: account.status,
          lastError: account.lastError,
          realtime: outlookWebhookEnabled ? ("webhook" as const) : ("polling" as const),
          connectedAt: account.createdAt,
        }
      : {}),
  };
};

export const startOutlookConnectService = async (userId: string) => {
  assertOutlookEnabled();
  const { state, binding, codeChallenge, ttlMs } = await createOauthState(userId, "outlook");
  return { url: buildOutlookAuthUrl(state, codeChallenge), binding, ttlMs };
};

export const completeOutlookConnectService = async (input: {
  state: string;
  code: string;
  binding: string | undefined;
}) => {
  assertOutlookEnabled();
  const stored = await consumeOauthState({ ...input, provider: "outlook" });

  let grant: Awaited<ReturnType<typeof exchangeOutlookCode>>;
  try {
    grant = await exchangeOutlookCode(input.code, stored.codeVerifier);
  } catch (err) {
    if (err instanceof OutlookApiError && err.code === "missing_scopes") throw new CallbackError("missing_scopes");
    logger.warn({ err: err instanceof Error ? err.message : err }, "Connexion Outlook échouée");
    throw new CallbackError("failed");
  }

  const values = {
    accountId: grant.accountId,
    accountEmail: grant.accountEmail,
    refreshToken: sealSecret(grant.refreshToken),
    accessToken: sealSecret(grant.accessToken),
    accessTokenExpiresAt: grant.expiresAt,
    scopes: grant.scopes,
    status: "active" as const,
    lastError: null,
  };

  const existing = await findMailAccount(stored.userId);
  if (existing && existing.accountId !== grant.accountId) {
    if (existing.status === "active") await deleteMailSubscription(existing);
    await db.delete(mailAccounts).where(eq(mailAccounts.id, existing.id));
  }

  const [account] =
    existing && existing.accountId === grant.accountId
      ? await db.update(mailAccounts).set(values).where(eq(mailAccounts.id, existing.id)).returning()
      : await db
          .insert(mailAccounts)
          .values({ userId: stored.userId, provider: "outlook", ...values })
          .returning();
  if (!account) throw new CallbackError("failed");

  startMailRealtime(account);
  return { userId: stored.userId };
};

export const disconnectOutlookService = async (userId: string) => {
  const account = await findMailAccount(userId);
  if (!account) return;
  if (account.status === "active") await deleteMailSubscription(account);
  await db.delete(mailAccounts).where(eq(mailAccounts.id, account.id));
};
