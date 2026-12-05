import { HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import {
  buildCalendarAuthUrl,
  exchangeCalendarCode,
  GoogleApiError,
  gmailOauthEnabled,
  MAIL_SCOPES,
} from "@/modules/integrations/google/google.client";
import { completeGoogleCalendarConnect } from "@/modules/integrations/integrations.service";
import { CallbackError, consumeOauthState, createOauthState } from "@/modules/integrations/oauth-state";
import { countMailAccounts } from "@/modules/mail/mail.account";
import { forgetContactPhotos } from "@/modules/mail/mail.contacts";
import { saveOauthMailAccount } from "@/modules/mail/mail.oauth";
import { MAX_MAIL_ACCOUNTS } from "@/modules/mail/mail.schema";
import { startImapWatcher } from "@/modules/mail/providers/imap/imap.realtime";
import { isOnline } from "@/socket/presence";

export const startGmailConnectService = async (userId: string) => {
  if (!gmailOauthEnabled) {
    throw new HttpError(503, "La connexion Gmail par Google n'est pas activée sur le serveur.");
  }
  if ((await countMailAccounts(userId)) >= MAX_MAIL_ACCOUNTS) {
    throw new HttpError(
      409,
      `Vous avez déjà ${MAX_MAIL_ACCOUNTS} comptes mail connectés. Retirez-en un pour en ajouter un autre.`,
    );
  }
  const { state, binding, codeChallenge, ttlMs } = await createOauthState(userId, "google", "mail");
  return { url: buildCalendarAuthUrl(state, codeChallenge, MAIL_SCOPES), binding, ttlMs };
};

const completeGmailConnect = async ({ userId, codeVerifier }: { userId: string; codeVerifier: string }, code: string) => {
  if (!gmailOauthEnabled) throw new CallbackError("failed", "mail");
  let grant: Awaited<ReturnType<typeof exchangeCalendarCode>>;
  try {
    grant = await exchangeCalendarCode(code, codeVerifier, MAIL_SCOPES);
  } catch (err) {
    if (err instanceof GoogleApiError && err.reason === "missing_scopes") throw new CallbackError("missing_scopes", "mail");
    logger.warn({ err: err instanceof Error ? err.message : err }, "Connexion Gmail échouée");
    throw new CallbackError("failed", "mail");
  }
  if (!grant.accountEmail) throw new CallbackError("failed", "mail");
  const account = await saveOauthMailAccount(userId, "gmail", {
    accountId: grant.accountId,
    email: grant.accountEmail,
    displayName: grant.displayName,
    accessToken: grant.accessToken,
    refreshToken: grant.refreshToken,
    expiresAt: grant.expiresAt,
    scopes: grant.scopes,
  });
  forgetContactPhotos(account.id);
  if (isOnline(userId)) startImapWatcher(account);
  return account.id;
};

export type GoogleCallbackResult = { purpose: "calendar" } | { purpose: "mail"; accountId: string };

export const completeGoogleCallbackService = async (input: {
  state: string;
  code: string;
  binding: string | undefined;
}): Promise<GoogleCallbackResult> => {
  const stored = await consumeOauthState({ ...input, provider: "google" });
  try {
    if (stored.purpose === "mail") return { purpose: "mail", accountId: await completeGmailConnect(stored, input.code) };
    await completeGoogleCalendarConnect(stored, input.code);
    return { purpose: "calendar" };
  } catch (err) {
    if (err instanceof CallbackError) throw err;
    logger.error({ err, purpose: stored.purpose }, "Connexion Google échouée");
    throw new CallbackError("failed", stored.purpose);
  }
};
