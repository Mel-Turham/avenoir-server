import { and, eq, sql } from "drizzle-orm";
import { db } from "@/config/db";
import { HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import { sealSecret, secretBoxEnabled } from "@/lib/secret-box";
import { type MailAccount, mailAccounts } from "@/models";
import { countMailAccounts, findMailAccount, NOT_CONNECTED } from "@/modules/mail/mail.account";
import { type CreateAccountInput, MAX_MAIL_ACCOUNTS, type UpdateAccountInput } from "@/modules/mail/mail.schema";
import {
  classifyMailError,
  closeImap,
  imapAuthMessage,
  type MailCredentials,
  MailServerError,
  testImapLogin,
  testSmtpLogin,
} from "@/modules/mail/providers/imap/imap.connection";
import { startImapWatcher, stopImapWatcher } from "@/modules/mail/providers/imap/imap.realtime";
import { isOnline } from "@/socket/presence";

const LABELS = { imap: "IMAP (réception)", smtp: "SMTP (envoi)" } as const;

const connectionError = (err: unknown, server: "imap" | "smtp", email: string, imapHost: string) => {
  const label = LABELS[err instanceof MailServerError ? err.server : server];
  switch (classifyMailError(err)) {
    case "auth":
      return new HttpError(422, imapAuthMessage({ provider: "imap", email, imapHost }, err), [
        { source: "body", field: "password", message: "Identifiants refusés." },
      ]);
    case "certificate":
      return new HttpError(422, `Le certificat du serveur ${label} n'est pas valide.`);
    case "insecure":
      return new HttpError(422, `Le serveur ${label} ne propose pas de connexion chiffrée sur ce port. Essayez le port SSL/TLS.`);
    case "unsafe_host":
      return new HttpError(422, `Ce serveur ${label} n'est pas autorisé.`, [
        { source: "body", field: `${server}.host`, message: "Serveur non autorisé." },
      ]);
    case "connection":
      return new HttpError(422, `Impossible de joindre le serveur ${label}. Vérifiez l'adresse, le port et le chiffrement.`, [
        { source: "body", field: `${server}.host`, message: "Serveur injoignable." },
      ]);
    default:
      logger.warn({ err: err instanceof Error ? err.message : err, server }, "Test de connexion mail échoué");
      return new HttpError(422, `La connexion au serveur ${label} a échoué.`);
  }
};

const verifyCredentials = async (credentials: MailCredentials, email: string) => {
  try {
    await testImapLogin(credentials);
  } catch (err) {
    throw connectionError(err, "imap", email, credentials.imap.host);
  }
  try {
    await testSmtpLogin(credentials);
  } catch (err) {
    throw connectionError(err, "smtp", email, credentials.imap.host);
  }
};

const identityOf = (credentials: MailCredentials) =>
  `${credentials.username.toLowerCase()}@${credentials.imap.host}:${credentials.imap.port}`;

const isUniqueViolation = (err: unknown): boolean => {
  if (typeof err !== "object" || err === null) return false;
  if ("code" in err && err.code === "23505") return true;
  return "cause" in err && isUniqueViolation(err.cause);
};

const DUPLICATE = "Cette adresse mail est déjà connectée.";

const ensureAvailable = () => {
  if (!secretBoxEnabled) throw new HttpError(503, "Ce type de compte mail n'est pas disponible sur le serveur.");
};

export const createImapAccount = async (userId: string, input: CreateAccountInput) => {
  ensureAvailable();
  if ((await countMailAccounts(userId)) >= MAX_MAIL_ACCOUNTS) {
    throw new HttpError(409, `Vous avez atteint la limite de ${MAX_MAIL_ACCOUNTS} comptes mail.`);
  }
  const duplicate = await db.query.mailAccounts.findFirst({
    where: and(eq(mailAccounts.userId, userId), sql`lower(${mailAccounts.email}) = ${input.email.toLowerCase()}`),
    columns: { id: true },
  });
  if (duplicate) throw new HttpError(409, DUPLICATE);

  const credentials: MailCredentials = {
    username: input.username ?? input.email,
    password: input.password,
    imap: input.imap,
    smtp: input.smtp,
  };
  await verifyCredentials(credentials, input.email);

  try {
    const [account] = await db
      .insert(mailAccounts)
      .values({
        userId,
        provider: "imap",
        email: input.email,
        displayName: input.displayName ?? null,
        accountId: identityOf(credentials),
        username: credentials.username,
        password: sealSecret(credentials.password),
        imapHost: input.imap.host,
        imapPort: input.imap.port,
        imapSecurity: input.imap.security,
        smtpHost: input.smtp.host,
        smtpPort: input.smtp.port,
        smtpSecurity: input.smtp.security,
        status: "active",
      })
      .returning();
    if (!account) throw new HttpError(500, "Impossible d'enregistrer le compte mail.");
    if (isOnline(userId)) startImapWatcher(account);
    return account;
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, DUPLICATE);
    throw err;
  }
};

export const updateImapAccount = async (
  userId: string,
  accountId: string,
  input: UpdateAccountInput,
): Promise<MailAccount> => {
  const account = await findMailAccount(userId, accountId);
  if (!account) throw new HttpError(404, NOT_CONNECTED);

  const credentialsChanged =
    input.username !== undefined || input.password !== undefined || input.imap !== undefined || input.smtp !== undefined;
  if (credentialsChanged && account.provider !== "imap") {
    throw new HttpError(422, "Les paramètres de connexion de ce compte ne se modifient pas ici.");
  }

  const changes: Partial<typeof mailAccounts.$inferInsert> = {};
  if (input.displayName !== undefined) changes.displayName = input.displayName;

  if (credentialsChanged) {
    ensureAvailable();
    if (input.password === undefined) {
      throw new HttpError(422, "Saisissez le mot de passe pour modifier les paramètres de connexion.", [
        { source: "body", field: "password", message: "Mot de passe requis." },
      ]);
    }
    const credentials: MailCredentials = {
      username: input.username ?? account.username ?? account.email,
      password: input.password,
      imap: input.imap ?? {
        host: account.imapHost ?? "",
        port: account.imapPort ?? 0,
        security: account.imapSecurity ?? "tls",
      },
      smtp: input.smtp ?? {
        host: account.smtpHost ?? "",
        port: account.smtpPort ?? 0,
        security: account.smtpSecurity ?? "tls",
      },
    };
    await verifyCredentials(credentials, account.email);
    Object.assign(changes, {
      accountId: identityOf(credentials),
      username: credentials.username,
      password: sealSecret(credentials.password),
      imapHost: credentials.imap.host,
      imapPort: credentials.imap.port,
      imapSecurity: credentials.imap.security,
      smtpHost: credentials.smtp.host,
      smtpPort: credentials.smtp.port,
      smtpSecurity: credentials.smtp.security,
      status: "active",
      lastError: null,
    } satisfies Partial<typeof mailAccounts.$inferInsert>);
  }

  if (Object.keys(changes).length === 0) return account;
  try {
    const [updated] = await db
      .update(mailAccounts)
      .set(changes)
      .where(and(eq(mailAccounts.id, account.id), eq(mailAccounts.userId, userId)))
      .returning();
    if (!updated) throw new HttpError(404, NOT_CONNECTED);
    if (credentialsChanged) {
      closeImap(account.id);
      stopImapWatcher(account.id);
      if (isOnline(userId)) startImapWatcher(updated);
    }
    return updated;
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, DUPLICATE);
    throw err;
  }
};
