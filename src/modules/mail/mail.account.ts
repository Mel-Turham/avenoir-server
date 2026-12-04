import { and, eq } from "drizzle-orm";
import { db } from "@/config/db";
import { HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import { type MailAccount, mailAccounts } from "@/models";
import {
  OutlookApiError,
  OutlookAuthRevokedError,
  outlookMailEnabled,
} from "@/modules/integrations/outlook/outlook.client";

export const NOT_CONNECTED = "Aucun compte Outlook n'est connecté.";
export const REVOKED_MESSAGE = "L'accès à Outlook a été révoqué. Reconnectez votre compte.";
const FORBIDDEN_MESSAGE = "Permissions Outlook insuffisantes. Reconnectez votre compte.";

export const findMailAccount = (userId: string) =>
  db.query.mailAccounts.findFirst({
    where: and(eq(mailAccounts.userId, userId), eq(mailAccounts.provider, "outlook")),
  });

export const assertOutlookEnabled = () => {
  if (!outlookMailEnabled) {
    throw new HttpError(503, "L'intégration Outlook n'est pas configurée sur le serveur.");
  }
};

export const requireMailAccount = async (userId: string) => {
  assertOutlookEnabled();
  const account = await findMailAccount(userId);
  if (!account) throw new HttpError(404, NOT_CONNECTED);
  if (account.status === "revoked") throw new HttpError(409, REVOKED_MESSAGE);
  return account;
};

export const markAccountFailed = async (account: MailAccount, err: unknown) => {
  const revoked = err instanceof OutlookAuthRevokedError;
  const forbidden = err instanceof OutlookApiError && err.status === 403 && err.code === "ErrorAccessDenied";
  if (!revoked && !forbidden) return false;
  await db
    .update(mailAccounts)
    .set({
      status: revoked ? "revoked" : "error",
      lastError: revoked ? REVOKED_MESSAGE : FORBIDDEN_MESSAGE,
    })
    .where(eq(mailAccounts.id, account.id));
  return true;
};

const NOT_FOUND_CODES = new Set(["ErrorItemNotFound", "ErrorInvalidIdMalformed", "ResourceNotFound"]);

export const toMailHttpError = async (account: MailAccount, err: unknown, notFound = "Mail introuvable.") => {
  if (err instanceof HttpError) return err;
  if (err instanceof OutlookAuthRevokedError) {
    await markAccountFailed(account, err);
    return new HttpError(409, REVOKED_MESSAGE);
  }
  if (err instanceof OutlookApiError) {
    if (err.status === 404 || (err.code && NOT_FOUND_CODES.has(err.code))) return new HttpError(404, notFound);
    if (err.status === 403) {
      await markAccountFailed(account, err);
      return new HttpError(403, FORBIDDEN_MESSAGE);
    }
    if (err.status === 429) return new HttpError(429, "Outlook limite les requêtes, réessayez dans un instant.");
    if (err.status === 400 || err.status === 413 || err.status === 422) {
      return new HttpError(422, "Outlook a refusé la requête. Vérifiez les destinataires et les pièces jointes.");
    }
    logger.warn({ status: err.status, code: err.code }, "Erreur Microsoft Graph");
    return new HttpError(502, "Outlook est indisponible, réessayez dans un instant.");
  }
  return err;
};

export const withMailAccount = async <T>(
  userId: string,
  run: (account: MailAccount) => Promise<T>,
  notFound?: string,
): Promise<T> => {
  const account = await requireMailAccount(userId);
  try {
    return await run(account);
  } catch (err) {
    throw await toMailHttpError(account, err, notFound);
  }
};
