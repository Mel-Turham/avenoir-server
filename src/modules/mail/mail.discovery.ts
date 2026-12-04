import { Resolver } from "node:dns/promises";
import { HttpError } from "@/lib/http-error";
import { fetchPublicText, isValidHostname } from "@/lib/network-guard";
import { logger } from "@/lib/logger";
import { findProvider } from "@/modules/mail/providers";

export type MailSecurity = "tls" | "starttls";
export type ServerSettings = { host: string; port: number; security: MailSecurity };

export type DiscoverySource = "known" | "autoconfig" | "ispdb" | "srv" | "guess";

export type OAuthDiscovery = {
  method: "oauth";
  provider: "outlook";
  available: boolean;
  email: string;
  providerName: string;
};

export type PasswordDiscovery = {
  method: "password";
  provider: "imap";
  available: boolean;
  email: string;
  providerName: string | null;
  username: string;
  imap: ServerSettings;
  smtp: ServerSettings;
  source: DiscoverySource;
  verified: boolean;
  appPassword: { url: string } | null;
};

export type MailDiscovery = OAuthDiscovery | PasswordDiscovery;

export const ALLOWED_IMAP: Record<number, MailSecurity> = { 993: "tls", 143: "starttls" };
export const ALLOWED_SMTP: Record<number, MailSecurity> = { 465: "tls", 587: "starttls" };

const MICROSOFT_DOMAINS = new Set([
  "outlook.com", "outlook.fr", "outlook.be", "outlook.de", "outlook.es", "outlook.it",
  "hotmail.com", "hotmail.fr", "hotmail.be", "hotmail.co.uk", "hotmail.de", "hotmail.es", "hotmail.it",
  "live.com", "live.fr", "live.be", "live.co.uk", "msn.com", "windowslive.com",
]);
const GOOGLE_DOMAINS = new Set(["gmail.com", "googlemail.com"]);
const ICLOUD_DOMAINS = new Set(["icloud.com", "me.com", "mac.com"]);
const YAHOO_DOMAIN = /^(?:yahoo|ymail|rocketmail)\.[a-z.]+$/;

const GOOGLE_APP_PASSWORD = "https://myaccount.google.com/apppasswords";
const YAHOO_APP_PASSWORD = "https://login.yahoo.com/myaccount/security/app-password";
const ICLOUD_APP_PASSWORD = "https://account.apple.com/account/manage";

const GMAIL_SERVERS = {
  imap: { host: "imap.gmail.com", port: 993, security: "tls" as const },
  smtp: { host: "smtp.gmail.com", port: 465, security: "tls" as const },
};

const ISPDB_URL = "https://autoconfig.thunderbird.net/v1.1/";
const CACHE_TTL_MS = 60 * 60 * 1000;
const UNKNOWN_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 1000;

const resolver = new Resolver({ timeout: 3_000, tries: 1 });

type ServerConfig = { imap: ServerSettings; smtp: ServerSettings; usernameTemplate: string; providerName: string | null };

const cache = new Map<string, { expiresAt: number; value: Promise<DomainConfig> }>();

type DomainConfig =
  | { kind: "microsoft" }
  | { kind: "google"; workspace: boolean }
  | { kind: "servers"; config: ServerConfig; source: DiscoverySource; verified: boolean }
  | { kind: "unknown" };

const domainOf = (email: string) => {
  const raw = email.slice(email.lastIndexOf("@") + 1).trim().toLowerCase();
  let domain: string;
  try {
    domain = new URL(`http://${raw}`).hostname;
  } catch {
    domain = "";
  }
  if (!isValidHostname(domain)) {
    throw new HttpError(422, "Adresse mail invalide.", [
      { source: "body", field: "email", message: "Adresse mail invalide." },
    ]);
  }
  return domain;
};

const baseDomain = (host: string) => {
  const labels = host.toLowerCase().replace(/\.$/, "").split(".");
  const tld = labels.at(-1) ?? "";
  const second = labels.at(-2) ?? "";
  const keep = tld.length === 2 && second.length <= 3 && labels.length > 2 ? 3 : 2;
  return labels.slice(-keep).join(".");
};

const isGoogleMx = (host: string) => /(?:^|\.)(?:google|googlemail)\.com$/.test(host);
const isMicrosoftMx = (host: string) => /(?:\.mail\.protection\.outlook\.com|(?:^|\.)outlook\.com|(?:^|\.)hotmail\.com)$/.test(host);

const decodeXml = (value: string) =>
  value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

const tagValue = (block: string, name: string) => {
  const match = block.match(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`, "i"));
  return match?.[1] ? decodeXml(match[1]) : undefined;
};

const tagValues = (block: string, name: string) =>
  [...block.matchAll(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`, "gi"))].map((m) => decodeXml(m[1] ?? ""));

const PASSWORD_AUTH = new Set(["password-cleartext", "password-encrypted", "plain", "secure"]);

const SOCKET_TYPES: Record<string, MailSecurity> = { ssl: "tls", tls: "tls", starttls: "starttls" };

type ParsedServer = ServerSettings & { username: string };

const parseServers = (xml: string, element: "incomingServer" | "outgoingServer", type: "imap" | "smtp") => {
  const allowed = type === "imap" ? ALLOWED_IMAP : ALLOWED_SMTP;
  const pattern = new RegExp(`<${element}[^>]*type=["']${type}["'][^>]*>([\\s\\S]*?)</${element}>`, "gi");
  const servers: ParsedServer[] = [];
  for (const match of xml.matchAll(pattern)) {
    const block = match[1] ?? "";
    const host = tagValue(block, "hostname")?.toLowerCase();
    const port = Number(tagValue(block, "port"));
    const security = SOCKET_TYPES[(tagValue(block, "socketType") ?? "").toLowerCase()];
    const auths = tagValues(block, "authentication").map((a) => a.toLowerCase());
    if (!host || !isValidHostname(host) || !security || allowed[port] !== security) continue;
    if (auths.length > 0 && !auths.some((a) => PASSWORD_AUTH.has(a))) continue;
    servers.push({ host, port, security, username: tagValue(block, "username") ?? "%EMAILADDRESS%" });
  }
  return servers.sort((a, b) => (a.security === b.security ? 0 : a.security === "tls" ? -1 : 1));
};

const parseConfig = (xml: string): ServerConfig | null => {
  if (!/<clientConfig[\s>]/i.test(xml)) return null;
  const [imap] = parseServers(xml, "incomingServer", "imap");
  const [smtp] = parseServers(xml, "outgoingServer", "smtp");
  if (!imap || !smtp) return null;
  return {
    imap: { host: imap.host, port: imap.port, security: imap.security },
    smtp: { host: smtp.host, port: smtp.port, security: smtp.security },
    usernameTemplate: imap.username,
    providerName: tagValue(xml, "displayName")?.slice(0, 120) ?? null,
  };
};

const fetchConfig = async (url: string) => {
  try {
    const xml = await fetchPublicText(url);
    return xml ? parseConfig(xml) : null;
  } catch {
    return null;
  }
};

const resolveMx = async (domain: string) => {
  try {
    const records = await resolver.resolveMx(domain);
    return records.sort((a, b) => a.priority - b.priority).map((r) => r.exchange.toLowerCase());
  } catch {
    return [];
  }
};

const firstSrv = async (name: string) => {
  try {
    const records = await resolver.resolveSrv(name);
    return records
      .filter((r) => r.name && r.name !== "." && isValidHostname(r.name))
      .sort((a, b) => a.priority - b.priority || b.weight - a.weight)[0];
  } catch {
    return undefined;
  }
};

const srvSettings = async (
  candidates: { name: string; security: MailSecurity }[],
  allowed: Record<number, MailSecurity>,
) => {
  for (const candidate of candidates) {
    const record = await firstSrv(candidate.name);
    if (record && allowed[record.port] === candidate.security) {
      return { host: record.name.toLowerCase(), port: record.port, security: candidate.security };
    }
  }
  return null;
};

const fromSrv = async (domain: string): Promise<ServerConfig | null> => {
  const [imap, smtp] = await Promise.all([
    srvSettings(
      [
        { name: `_imaps._tcp.${domain}`, security: "tls" },
        { name: `_imap._tcp.${domain}`, security: "starttls" },
      ],
      ALLOWED_IMAP,
    ),
    srvSettings(
      [
        { name: `_submissions._tcp.${domain}`, security: "tls" },
        { name: `_submission._tcp.${domain}`, security: "starttls" },
      ],
      ALLOWED_SMTP,
    ),
  ]);
  return imap && smtp ? { imap, smtp, usernameTemplate: "%EMAILADDRESS%", providerName: null } : null;
};

const hostExists = async (host: string) => {
  try {
    const [v4, v6] = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
    return (v4.status === "fulfilled" && v4.value.length > 0) || (v6.status === "fulfilled" && v6.value.length > 0);
  } catch {
    return false;
  }
};

const guess = async (domain: string): Promise<ServerConfig | null> => {
  const pick = async (prefixes: string[]) => {
    for (const prefix of prefixes) {
      if (await hostExists(`${prefix}.${domain}`)) return `${prefix}.${domain}`;
    }
    return null;
  };
  const [imapHost, smtpHost] = await Promise.all([pick(["imap", "mail"]), pick(["smtp", "mail"])]);
  if (!imapHost || !smtpHost) return null;
  return {
    imap: { host: imapHost, port: 993, security: "tls" },
    smtp: { host: smtpHost, port: 465, security: "tls" },
    usernameTemplate: "%EMAILADDRESS%",
    providerName: null,
  };
};

const lookupDomain = async (domain: string): Promise<DomainConfig> => {
  if (MICROSOFT_DOMAINS.has(domain)) return { kind: "microsoft" };
  if (GOOGLE_DOMAINS.has(domain)) return { kind: "google", workspace: false };

  const mx = await resolveMx(domain);
  if (mx.some(isMicrosoftMx)) return { kind: "microsoft" };
  if (mx.some(isGoogleMx)) return { kind: "google", workspace: true };

  const mxBase = mx[0] ? baseDomain(mx[0]) : null;
  const [ownAutoconfig, wellKnown, ispdb, ispdbMx, srv] = await Promise.all([
    fetchConfig(`https://autoconfig.${domain}/mail/config-v1.1.xml`),
    fetchConfig(`https://${domain}/.well-known/autoconfig/mail/config-v1.1.xml`),
    fetchConfig(`${ISPDB_URL}${encodeURIComponent(domain)}`),
    mxBase && mxBase !== domain ? fetchConfig(`${ISPDB_URL}${encodeURIComponent(mxBase)}`) : Promise.resolve(null),
    fromSrv(domain),
  ]);

  const found: [ServerConfig | null, DiscoverySource][] = [
    [ownAutoconfig ?? wellKnown, "autoconfig"],
    [ispdb ?? ispdbMx, "ispdb"],
    [srv, "srv"],
  ];
  for (const [config, source] of found) {
    if (config) return { kind: "servers", config, source, verified: true };
  }

  if (mx.length === 0 && !(await hostExists(domain))) return { kind: "unknown" };
  const guessed = await guess(domain);
  return guessed ? { kind: "servers", config: guessed, source: "guess", verified: false } : { kind: "unknown" };
};

const cachedLookup = (domain: string) => {
  const now = Date.now();
  const hit = cache.get(domain);
  if (hit && hit.expiresAt > now) return hit.value;
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  const entry = { expiresAt: now + CACHE_TTL_MS, value: Promise.resolve<DomainConfig>({ kind: "unknown" }) };
  entry.value = lookupDomain(domain).then(
    (config) => {
      if (config.kind === "unknown") entry.expiresAt = Date.now() + UNKNOWN_TTL_MS;
      return config;
    },
    (err: unknown) => {
      cache.delete(domain);
      throw err;
    },
  );
  cache.set(domain, entry);
  return entry.value;
};

const appPasswordFor = (domain: string, google: boolean) => {
  if (google) return { url: GOOGLE_APP_PASSWORD };
  if (YAHOO_DOMAIN.test(domain)) return { url: YAHOO_APP_PASSWORD };
  if (ICLOUD_DOMAINS.has(domain)) return { url: ICLOUD_APP_PASSWORD };
  return null;
};

const fillUsername = (template: string, email: string) => {
  const at = email.lastIndexOf("@");
  return template
    .replace(/%EMAILADDRESS%/gi, email)
    .replace(/%EMAILLOCALPART%/gi, email.slice(0, at))
    .replace(/%EMAILDOMAIN%/gi, email.slice(at + 1))
    .slice(0, 255);
};

const imapAvailable = () => findProvider("imap")?.available() ?? false;

export const discoverMailSettings = async (rawEmail: string): Promise<MailDiscovery> => {
  const email = rawEmail.trim();
  const domain = domainOf(email);

  let config: DomainConfig;
  try {
    config = await cachedLookup(domain);
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : err, domain }, "Détection du serveur mail échouée");
    config = { kind: "unknown" };
  }

  if (config.kind === "microsoft") {
    return {
      method: "oauth",
      provider: "outlook",
      available: findProvider("outlook")?.available() ?? false,
      email,
      providerName: "Microsoft",
    };
  }

  if (config.kind === "google") {
    return {
      method: "password",
      provider: "imap",
      available: imapAvailable(),
      email,
      providerName: config.workspace ? "Google Workspace" : "Gmail",
      username: email,
      ...GMAIL_SERVERS,
      source: "known",
      verified: true,
      appPassword: appPasswordFor(domain, true),
    };
  }

  if (config.kind === "unknown") {
    throw new HttpError(422, "Impossible de trouver le serveur mail de ce domaine. Renseignez-le manuellement.", [
      { source: "body", field: "email", message: "Serveur mail introuvable." },
    ]);
  }

  return {
    method: "password",
    provider: "imap",
    available: imapAvailable(),
    email,
    providerName: config.config.providerName,
    username: fillUsername(config.config.usernameTemplate, email),
    imap: config.config.imap,
    smtp: config.config.smtp,
    source: config.source,
    verified: config.verified,
    appPassword: appPasswordFor(domain, false),
  };
};
