import { AuthenticationFailure, ImapFlow, type ImapFlowOptions } from "imapflow";
import nodemailer from "nodemailer";
import { resolvePublicHost, UnsafeHostError } from "@/lib/network-guard";
import { openSecret } from "@/lib/secret-box";
import type { MailAccount } from "@/models";
import { GoogleAuthRevokedError, googleAccessToken } from "@/modules/integrations/google/google.client";
import { authFailureMessage, brandOf } from "@/modules/mail/mail.brands";
import { ALLOWED_IMAP, ALLOWED_SMTP, type MailSecurity } from "@/modules/mail/mail.servers";
import { ImapNotFoundError } from "@/modules/mail/providers/imap/imap.ids";

export type Endpoint = { host: string; port: number; security: MailSecurity };

export type MailCredentials = {
  username: string;
  imap: Endpoint;
  smtp: Endpoint;
} & ({ password: string; accessToken?: undefined } | { accessToken: string; password?: undefined });

export const GMAIL_SERVERS: { imap: Endpoint; smtp: Endpoint } = {
  imap: { host: "imap.gmail.com", port: 993, security: "tls" },
  smtp: { host: "smtp.gmail.com", port: 465, security: "tls" },
};

export type MailServerFailure =
  | "auth"
  | "connection"
  | "certificate"
  | "insecure"
  | "unsafe_host"
  | "rejected"
  | "not_found";

export class MailServerError extends Error {
  constructor(
    public readonly kind: MailServerFailure,
    public readonly server: "imap" | "smtp",
    message: string,
  ) {
    super(message);
    this.name = "MailServerError";
  }
}

const APP_PASSWORD_HINTS = /application-specific|app(?:lication)? password|apppassword|weblogin|webalert/i;

const textOf = (err: unknown) => {
  if (typeof err !== "object" || err === null) return "";
  return ["responseText", "response", "message"]
    .map((key) => (key in err ? Reflect.get(err, key) : undefined))
    .filter((value): value is string => typeof value === "string")
    .join(" ");
};

export const imapAuthMessage = (
  account: Pick<MailAccount, "provider" | "email" | "imapHost">,
  err: unknown,
) =>
  account.provider === "gmail"
    ? "Google a retiré l'accès à ce compte Gmail. Reconnectez-le avec Google."
    : authFailureMessage(brandOf(account), APP_PASSWORD_HINTS.test(textOf(err)));

const CONNECT_TIMEOUT_MS = 15_000;
const IDLE_CLOSE_MS = 5 * 60_000;
const MAX_POOLED = 200;

const CERTIFICATE_CODES = new Set([
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

const CONNECTION_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ETIMEDOUT",
  "ETIMEOUT",
  "ECONNECTION",
  "ESOCKET",
  "EPROTOCOL",
  "CONNECT_TIMEOUT",
  "GREETING_TIMEOUT",
  "UPGRADE_TIMEOUT",
  "NoConnection",
  "EConnectionClosed",
  "ClosedAfterConnectText",
  "ClosedAfterConnectTLS",
]);

const errorCode = (err: unknown) =>
  typeof err === "object" && err !== null && "code" in err && typeof err.code === "string" ? err.code : undefined;

const responseCode = (err: unknown) =>
  typeof err === "object" && err !== null && "responseCode" in err && typeof err.responseCode === "number"
    ? err.responseCode
    : undefined;

export const classifyMailError = (err: unknown): MailServerFailure | null => {
  if (err instanceof MailServerError) return err.kind;
  if (err instanceof ImapNotFoundError) return "not_found";
  if (err instanceof UnsafeHostError) return "unsafe_host";
  if (err instanceof AuthenticationFailure || err instanceof GoogleAuthRevokedError) return "auth";
  if (typeof err === "object" && err !== null && "authenticationFailed" in err && err.authenticationFailed === true) {
    return "auth";
  }
  if (typeof err === "object" && err !== null && "tlsFailed" in err && err.tlsFailed === true) return "insecure";
  const code = errorCode(err);
  if (code === "EAUTH") return "auth";
  if (code === "ETLS") return "insecure";
  if (code && CERTIFICATE_CODES.has(code)) return "certificate";
  if (code === "EENVELOPE" || code === "EMESSAGE") return "rejected";
  if (code && CONNECTION_CODES.has(code)) return "connection";
  const status = responseCode(err);
  if (status && status >= 500) return "rejected";
  return null;
};

const pin = async (endpoint: Endpoint, allowed: Record<number, MailSecurity>, server: "imap" | "smtp") => {
  if (allowed[endpoint.port] !== endpoint.security) {
    throw new MailServerError("unsafe_host", server, "Port ou chiffrement non autorisé");
  }
  try {
    const [address] = await resolvePublicHost(endpoint.host);
    if (!address) throw new UnsafeHostError(endpoint.host);
    return address.address;
  } catch {
    throw new MailServerError("unsafe_host", server, `Serveur non autorisé : ${endpoint.host}`);
  }
};

export const createImapClient = async (
  credentials: MailCredentials,
  options: Pick<ImapFlowOptions, "maxIdleTime" | "autoIdleDelay"> = {},
) => {
  const { imap } = credentials;
  const address = await pin(imap, ALLOWED_IMAP, "imap");
  return new ImapFlow({
    host: address,
    port: imap.port,
    secure: imap.security === "tls",
    ...(imap.security === "starttls" ? { doSTARTTLS: true } : {}),
    servername: imap.host,
    tls: { servername: imap.host, minVersion: "TLSv1.2" },
    auth: credentials.accessToken
      ? { user: credentials.username, accessToken: credentials.accessToken }
      : { user: credentials.username, pass: credentials.password },
    logger: false,
    clientInfo: { name: "Avenoir" },
    connectionTimeout: CONNECT_TIMEOUT_MS,
    greetingTimeout: CONNECT_TIMEOUT_MS,
    socketTimeout: 5 * 60_000,
    ...options,
  });
};

export const createSmtpTransport = async (credentials: MailCredentials) => {
  const { smtp } = credentials;
  const address = await pin(smtp, ALLOWED_SMTP, "smtp");
  return nodemailer.createTransport({
    host: address,
    port: smtp.port,
    secure: smtp.security === "tls",
    requireTLS: smtp.security === "starttls",
    tls: { servername: smtp.host, minVersion: "TLSv1.2" },
    auth: credentials.accessToken
      ? { type: "OAuth2", user: credentials.username, accessToken: credentials.accessToken }
      : { user: credentials.username, pass: credentials.password },
    connectionTimeout: CONNECT_TIMEOUT_MS,
    greetingTimeout: CONNECT_TIMEOUT_MS,
    socketTimeout: 60_000,
  });
};

export const credentialsOf = async (account: MailAccount): Promise<MailCredentials> => {
  if (account.provider === "gmail") {
    return { username: account.email, accessToken: await googleAccessToken(account), ...GMAIL_SERVERS };
  }
  if (
    !account.username ||
    !account.password ||
    !account.imapHost ||
    !account.imapPort ||
    !account.imapSecurity ||
    !account.smtpHost ||
    !account.smtpPort ||
    !account.smtpSecurity
  ) {
    throw new MailServerError("auth", "imap", "Identifiants IMAP incomplets");
  }
  return {
    username: account.username,
    password: openSecret(account.password),
    imap: { host: account.imapHost, port: account.imapPort, security: account.imapSecurity },
    smtp: { host: account.smtpHost, port: account.smtpPort, security: account.smtpSecurity },
  };
};

export const testImapLogin = async (credentials: MailCredentials) => {
  const client = await createImapClient(credentials);
  try {
    await client.connect();
    const inbox = await client.status("INBOX", { messages: true });
    if (!inbox) throw new MailServerError("rejected", "imap", "Boîte de réception introuvable");
  } finally {
    await client.logout().catch(() => client.close());
  }
};

export const testSmtpLogin = async (credentials: MailCredentials) => {
  const transport = await createSmtpTransport(credentials);
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
};

type PoolEntry = {
  key: string;
  client: Promise<ImapFlow>;
  timer?: ReturnType<typeof setTimeout>;
  usedAt: number;
  specialUse?: Map<string, string>;
};

const pool = new Map<string, PoolEntry>();

const poolKey = (account: MailAccount) =>
  [account.imapHost, account.imapPort, account.imapSecurity, account.username, account.password ?? account.refreshToken].join(
    "|",
  );

const disposeEntry = (accountId: string, entry: PoolEntry) => {
  clearTimeout(entry.timer);
  if (pool.get(accountId) === entry) pool.delete(accountId);
  entry.client
    .then((client) => client.logout().catch(() => client.close()))
    .catch(() => undefined);
};

const evictOldest = () => {
  if (pool.size < MAX_POOLED) return;
  let oldest: [string, PoolEntry] | undefined;
  for (const item of pool) {
    if (!oldest || item[1].usedAt < oldest[1].usedAt) oldest = item;
  }
  if (oldest) disposeEntry(oldest[0], oldest[1]);
};

const connectPooled = async (account: MailAccount, current: () => PoolEntry) => {
  const client = await createImapClient(await credentialsOf(account));
  client.on("error", () => disposeEntry(account.id, current()));
  client.on("close", () => {
    if (pool.get(account.id) === current()) pool.delete(account.id);
  });
  await client.connect();
  return client;
};

const openEntry = (account: MailAccount, key: string) => {
  evictOldest();
  const entry: PoolEntry = { key, usedAt: Date.now(), client: connectPooled(account, () => entry) };
  entry.client.catch(() => {
    if (pool.get(account.id) === entry) pool.delete(account.id);
  });
  pool.set(account.id, entry);
  return entry;
};

const acquire = async (account: MailAccount) => {
  const key = poolKey(account);
  let entry = pool.get(account.id);
  if (entry && entry.key !== key) {
    disposeEntry(account.id, entry);
    entry = undefined;
  }
  if (entry) {
    const client = await entry.client.catch(() => null);
    if (!client?.usable) {
      disposeEntry(account.id, entry);
      entry = undefined;
    }
  }
  entry ??= openEntry(account, key);
  clearTimeout(entry.timer);
  entry.usedAt = Date.now();
  return { entry, client: await entry.client };
};

export const withImap = async <T>(account: MailAccount, run: (client: ImapFlow, entry: PoolEntry) => Promise<T>) => {
  const { entry, client } = await acquire(account);
  try {
    return await run(client, entry);
  } finally {
    entry.usedAt = Date.now();
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => disposeEntry(account.id, entry), IDLE_CLOSE_MS);
  }
};

export const closeImap = (accountId: string) => {
  const entry = pool.get(accountId);
  if (entry) disposeEntry(accountId, entry);
};

export type { PoolEntry };
