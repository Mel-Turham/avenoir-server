import { resolveTxt } from "node:dns/promises";
import { apiUrl, appUrl, env } from "@/config/env";
import { fetchPublicBytes, isValidHostname } from "@/lib/network-guard";
import { GOOGLE_DOMAINS, MICROSOFT_DOMAINS } from "@/modules/mail/mail.brands";
import type { MailSummary } from "@/modules/mail/mail.mapper";

export type SenderLogo = { bytes: Buffer; contentType: string };

export type SenderLogoLookup = { status: "unknown" } | { status: "missing" } | { status: "found"; logo: SenderLogo };

type Entry =
  | { state: "known" }
  | { state: "resolving"; task: Promise<SenderLogo | null> }
  | { state: "found"; logo: SenderLogo; expires: number }
  | { state: "missing"; expires: number };

const FOUND_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MISSING_TTL_MS = 24 * 60 * 60 * 1000;
const RESOLVE_TIMEOUT_MS = 10_000;
const DNS_TIMEOUT_MS = 3_000;
const MAX_ENTRIES = 5_000;
const MAX_CACHED_BYTES = 40 * 1024 * 1024;
const MAX_CONCURRENT = 6;
const MAX_IMAGE_BYTES = 256 * 1024;
const MAX_PAGE_BYTES = 512 * 1024;
const MAX_PAGE_CANDIDATES = 3;

const CONSUMER_LABELS = new Set([
  "gmail", "googlemail", "yahoo", "ymail", "hotmail", "outlook", "live", "gmx", "yandex", "aol", "icloud",
  "proton", "protonmail",
]);

const CONSUMER_DOMAINS = new Set([
  "me.com", "mac.com", "msn.com", "mail.ru", "mail.com", "orange.fr", "wanadoo.fr", "free.fr", "sfr.fr", "neuf.fr",
  "laposte.net", "bbox.fr", "fastmail.com", "hey.com", "pm.me", "tutanota.com", "tuta.io", "web.de",
  "t-online.de", "libero.it", "zoho.com", "qq.com", "163.com", "126.com", "naver.com", "rocketmail.com",
]);

const SECOND_LEVEL_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "org.au", "co.jp", "ne.jp", "or.jp", "com.br",
  "com.mx", "co.za", "co.in", "co.nz", "com.cn", "com.tr", "co.kr", "com.sg", "com.ar", "co.il", "gouv.fr",
  "com.co",
]);

const entries = new Map<string, Entry>();
let cachedBytes = 0;
let active = 0;
const waiting: (() => void)[] = [];

const sizeOf = (entry: Entry | undefined) => (entry?.state === "found" ? entry.logo.bytes.byteLength : 0);

const store = (domain: string, entry: Entry) => {
  cachedBytes -= sizeOf(entries.get(domain));
  entries.delete(domain);
  entries.set(domain, entry);
  cachedBytes += sizeOf(entry);
  for (const [oldest, value] of entries) {
    if (entries.size <= MAX_ENTRIES && cachedBytes <= MAX_CACHED_BYTES) break;
    if (value.state === "resolving") continue;
    entries.delete(oldest);
    cachedBytes -= sizeOf(value);
  }
};

export const organizationDomain = (domain: string) => {
  const labels = domain.split(".");
  const size = labels.length >= 3 && SECOND_LEVEL_SUFFIXES.has(labels.slice(-2).join(".")) ? 3 : 2;
  return labels.slice(-size).join(".");
};

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
};

const APP_HOST = hostOf(appUrl);

const APP_SENDER_DOMAIN =
  /@([^\s>@]+)>?\s*$/.exec(env.EMAIL_FROM.trim())?.[1]?.toLowerCase().replace(/\.$/, "") ?? null;

const isAppSender = (domain: string) =>
  Boolean(APP_SENDER_DOMAIN && (domain === APP_SENDER_DOMAIN || domain.endsWith(`.${APP_SENDER_DOMAIN}`)));

export const senderDomain = (address: string | null | undefined) => {
  if (!address) return null;
  const at = address.lastIndexOf("@");
  if (at < 0) return null;
  const domain = address.slice(at + 1).trim().toLowerCase().replace(/\.$/, "");
  if (!isValidHostname(domain)) return null;
  if (APP_HOST && isValidHostname(APP_HOST) && isAppSender(domain)) return APP_HOST;
  const organization = organizationDomain(domain);
  const label = organization.split(".")[0] ?? "";
  if (
    CONSUMER_LABELS.has(label) ||
    CONSUMER_DOMAINS.has(organization) ||
    MICROSOFT_DOMAINS.has(organization) ||
    GOOGLE_DOMAINS.has(organization)
  ) {
    return null;
  }
  return organization;
};

export const senderLogoUrl = (domain: string) => `${apiUrl}/api/v1/mail/logos/${domain}`;

export const withSenderLogo = <T extends MailSummary>(message: T): T & { senderLogo: string | null } => {
  const domain = senderDomain(message.from?.email);
  if (domain && !entries.has(domain)) store(domain, { state: "known" });
  return { ...message, senderLogo: domain ? senderLogoUrl(domain) : null };
};

const startsWith = (bytes: Buffer, signature: number[], offset = 0) =>
  bytes.length >= offset + signature.length && signature.every((value, i) => bytes[offset + i] === value);

const sniffImage = (bytes: Buffer) => {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) {
    return "image/webp";
  }
  if (startsWith(bytes, [0x00, 0x00, 0x01, 0x00])) return "image/x-icon";
  const head = bytes.subarray(0, 2048).toString("utf8").replace(/^﻿/, "").trimStart();
  if (head.startsWith("<") && /<svg[\s>]/i.test(head)) return "image/svg+xml";
  return null;
};

const fetchImage = async (url: string): Promise<SenderLogo | null> => {
  const result = await fetchPublicBytes(url, {
    maxBytes: MAX_IMAGE_BYTES,
    maxRedirects: 2,
    accept: "image/*",
  }).catch(() => null);
  if (!result || result.bytes.byteLength === 0) return null;
  const contentType = sniffImage(result.bytes);
  return contentType ? { bytes: result.bytes, contentType } : null;
};

const withTimeout = <T>(task: Promise<T>, ms: number, fallback: T) =>
  Promise.race([task, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);

const bimiLogo = async (domain: string) => {
  const records = await withTimeout(
    resolveTxt(`default._bimi.${domain}`).catch(() => []),
    DNS_TIMEOUT_MS,
    [],
  );
  const record = records.map((chunks) => chunks.join("")).find((r) => /^v\s*=\s*BIMI1/i.test(r.trim()));
  if (!record) return null;
  const location = record
    .split(";")
    .map((tag) => tag.trim())
    .find((tag) => /^l\s*=/i.test(tag))
    ?.replace(/^l\s*=\s*/i, "")
    .split(",")[0]
    ?.trim();
  if (!location?.startsWith("https://")) return null;
  const logo = await fetchImage(location);
  return logo?.contentType === "image/svg+xml" ? logo : null;
};

const attributeOf = (tag: string, name: string) =>
  new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i")
    .exec(tag)
    ?.slice(1)
    .find((value) => value !== undefined)
    ?.trim() ?? null;

const pageIcons = (html: string, base: URL) => {
  const candidates: { url: string; score: number }[] = [];
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = attributeOf(tag, "rel")?.toLowerCase().split(/\s+/) ?? [];
    const href = attributeOf(tag, "href");
    if (!href || !(rel.includes("icon") || rel.includes("apple-touch-icon"))) continue;
    let url: URL;
    try {
      url = new URL(href.replaceAll("&amp;", "&"), base);
    } catch {
      continue;
    }
    if (url.protocol !== "https:") continue;
    const sizes = attributeOf(tag, "sizes")?.toLowerCase() ?? "";
    const declared = Math.max(0, ...[...sizes.matchAll(/(\d+)x\d+/g)].map((m) => Number(m[1])));
    const svg = attributeOf(tag, "type")?.toLowerCase() === "image/svg+xml" || /\.svg(?:$|\?)/i.test(url.pathname);
    const size = svg || sizes === "any" ? 512 : declared || (rel.includes("apple-touch-icon") ? 180 : 32);
    candidates.push({ url: url.toString(), score: size + (rel.includes("apple-touch-icon") ? 1 : 0) });
  }
  return candidates.sort((a, b) => b.score - a.score).slice(0, MAX_PAGE_CANDIDATES);
};

const siteLogo = async (domain: string) => {
  const page = await fetchPublicBytes(`https://${domain}/`, {
    maxBytes: MAX_PAGE_BYTES,
    maxRedirects: 3,
    accept: "text/html",
  }).catch(() => null);
  const origin = page ? page.url : new URL(`https://${domain}/`);
  if (page) {
    for (const candidate of pageIcons(page.bytes.toString("utf8"), page.url)) {
      const logo = await fetchImage(candidate.url);
      if (logo) return logo;
    }
  }
  for (const path of ["/apple-touch-icon.png", "/favicon.ico"]) {
    const logo = await fetchImage(new URL(path, origin).toString());
    if (logo) return logo;
  }
  return null;
};

const acquire = async () => {
  if (active < MAX_CONCURRENT) {
    active += 1;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
};

const release = () => {
  const next = waiting.shift();
  if (next) next();
  else active -= 1;
};

const resolveLogo = async (domain: string) => {
  await acquire();
  try {
    const lookup = (async () => (await bimiLogo(domain)) ?? (await siteLogo(domain)))().catch(() => null);
    return await withTimeout(lookup, RESOLVE_TIMEOUT_MS, null);
  } finally {
    release();
  }
};

export const getSenderLogo = async (domain: string): Promise<SenderLogoLookup> => {
  const entry = entries.get(domain);
  if (!entry) return { status: "unknown" };
  const now = Date.now();
  if (entry.state === "found" && entry.expires > now) return { status: "found", logo: entry.logo };
  if (entry.state === "missing" && entry.expires > now) return { status: "missing" };
  const task =
    entry.state === "resolving"
      ? entry.task
      : (() => {
          const started = resolveLogo(domain).then((logo) => {
            store(
              domain,
              logo
                ? { state: "found", logo, expires: Date.now() + FOUND_TTL_MS }
                : { state: "missing", expires: Date.now() + MISSING_TTL_MS },
            );
            return logo;
          });
          store(domain, { state: "resolving", task: started });
          return started;
        })();
  const logo = await task;
  return logo ? { status: "found", logo } : { status: "missing" };
};
