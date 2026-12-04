import { and, eq, ne, sql } from "drizzle-orm";
import { db } from "@/config/db";
import { HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import { sealSecret } from "@/lib/secret-box";
import { mailAccounts } from "@/models";
import { completeOutlookCalendarConnect } from "@/modules/integrations/integrations.service";
import { CallbackError, consumeOauthState, createOauthState } from "@/modules/integrations/oauth-state";
import { countMailAccounts } from "@/modules/mail/mail.account";
import { MAX_MAIL_ACCOUNTS } from "@/modules/mail/mail.schema";
import {
  buildOutlookAuthUrl,
  exchangeOutlookCode,
  fetchOutlookProfile,
  OutlookApiError,
  outlookMailEnabled,
} from "@/modules/mail/providers/outlook/outlook.client";
import { startMailRealtime } from "@/modules/mail/providers/outlook/outlook.realtime";

const TOO_MANY_ACCOUNTS = `Vous avez déjà ${MAX_MAIL_ACCOUNTS} comptes mail connectés. Retirez-en un pour en ajouter un autre.`;

const assertOutlookEnabled = () => {
  if (!outlookMailEnabled) {
    throw new HttpError(503, "L'intégration Outlook n'est pas configurée sur le serveur.");
  }
};

export const startOutlookConnectService = async (userId: string) => {
  assertOutlookEnabled();
  if ((await countMailAccounts(userId)) >= MAX_MAIL_ACCOUNTS) throw new HttpError(409, TOO_MANY_ACCOUNTS);
  const { state, binding, codeChallenge, ttlMs } = await createOauthState(userId, "outlook", "mail");
  return { url: buildOutlookAuthUrl(state, codeChallenge), binding, ttlMs };
};

const exchange = async (code: string, codeVerifier: string) => {
  try {
    const grant = await exchangeOutlookCode(code, codeVerifier);
    const profile = await fetchOutlookProfile(grant.accessToken);
    const email = profile.email ?? grant.accountEmail;
    if (!email) throw new OutlookApiError(400, "Adresse mail Microsoft introuvable");
    return { ...grant, email, displayName: profile.displayName };
  } catch (err) {
    if (err instanceof OutlookApiError && err.code === "missing_scopes") throw new CallbackError("missing_scopes", "mail");
    logger.warn({ err: err instanceof Error ? err.message : err }, "Connexion Outlook échouée");
    throw new CallbackError("failed", "mail");
  }
};

const completeMailConnect = async ({ userId, codeVerifier }: { userId: string; codeVerifier: string }, code: string) => {
  const grant = await exchange(code, codeVerifier);

  const values = {
    email: grant.email,
    displayName: grant.displayName,
    refreshToken: sealSecret(grant.refreshToken),
    accessToken: sealSecret(grant.accessToken),
    accessTokenExpiresAt: grant.expiresAt,
    scopes: grant.scopes,
    status: "active" as const,
    lastError: null,
  };

  const existing = await db.query.mailAccounts.findFirst({
    where: and(
      eq(mailAccounts.userId, userId),
      eq(mailAccounts.provider, "outlook"),
      eq(mailAccounts.accountId, grant.accountId),
    ),
  });

  if (!existing) {
    if ((await countMailAccounts(userId)) >= MAX_MAIL_ACCOUNTS) throw new CallbackError("too_many_accounts", "mail");
    const duplicate = await db.query.mailAccounts.findFirst({
      where: and(eq(mailAccounts.userId, userId), sql`lower(${mailAccounts.email}) = lower(${grant.email})`),
      columns: { id: true },
    });
    if (duplicate) throw new CallbackError("already_connected", "mail");
  } else {
    const clash = await db.query.mailAccounts.findFirst({
      where: and(
        eq(mailAccounts.userId, userId),
        ne(mailAccounts.id, existing.id),
        sql`lower(${mailAccounts.email}) = lower(${grant.email})`,
      ),
      columns: { id: true },
    });
    if (clash) throw new CallbackError("already_connected", "mail");
  }

  const [account] = existing
    ? await db.update(mailAccounts).set(values).where(eq(mailAccounts.id, existing.id)).returning()
    : await db
        .insert(mailAccounts)
        .values({ userId, provider: "outlook", accountId: grant.accountId, ...values })
        .returning();
  if (!account) throw new CallbackError("failed", "mail");

  startMailRealtime(account);
  return account.id;
};

export type OutlookCallbackResult = { purpose: "mail"; accountId: string } | { purpose: "calendar" };

export const completeOutlookCallbackService = async (input: {
  state: string;
  code: string;
  binding: string | undefined;
}): Promise<OutlookCallbackResult> => {
  assertOutlookEnabled();
  const stored = await consumeOauthState({ ...input, provider: "outlook" });
  try {
    if (stored.purpose === "calendar") {
      await completeOutlookCalendarConnect(stored, input.code);
      return { purpose: "calendar" };
    }
    return { purpose: "mail", accountId: await completeMailConnect(stored, input.code) };
  } catch (err) {
    if (err instanceof CallbackError) throw err;
    logger.error({ err, purpose: stored.purpose }, "Connexion Outlook échouée");
    throw new CallbackError("failed", stored.purpose);
  }
};
