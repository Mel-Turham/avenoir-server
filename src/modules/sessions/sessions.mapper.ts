import type { Session } from "@/models";

export type DeviceType = "desktop" | "mobile" | "tablet" | "unknown";

const BROWSERS: [name: string, pattern: RegExp][] = [
  ["Edge", /Edg(?:e|A|iOS)?\/(\d+)/],
  ["Opera", /(?:OPR|Opera)\/(\d+)/],
  ["Samsung Internet", /SamsungBrowser\/(\d+)/],
  ["Firefox", /(?:Firefox|FxiOS)\/(\d+)/],
  ["Chrome", /(?:Chrome|CriOS)\/(\d+)/],
  ["Safari", /Version\/(\d+)[\d.]* (?:Mobile\/\S+ )?Safari/],
];

const SYSTEMS: [name: string, pattern: RegExp][] = [
  ["iOS", /iPhone|iPad|iPod/],
  ["Android", /Android/],
  ["Windows", /Windows/],
  ["ChromeOS", /CrOS/],
  ["macOS", /Macintosh|Mac OS X/],
  ["Linux", /Linux/],
];

const match = (userAgent: string, list: [string, RegExp][]) => {
  for (const [name, pattern] of list) {
    const found = userAgent.match(pattern);
    if (found) return { name, version: found[1] };
  }
  return null;
};

const deviceType = (userAgent: string, os: string | null): DeviceType => {
  if (/iPad|Tablet/i.test(userAgent)) return "tablet";
  if (/Android/.test(userAgent) && !/Mobile/.test(userAgent)) return "tablet";
  if (/Mobi|iPhone|iPod|Android/.test(userAgent)) return "mobile";
  return os ? "desktop" : "unknown";
};

const UNKNOWN_DEVICE = "Appareil inconnu";

export const parseUserAgent = (userAgent: string | null) => {
  if (!userAgent) {
    return {
      type: "unknown" as DeviceType,
      browser: null,
      os: null,
      label: UNKNOWN_DEVICE,
    };
  }
  const browser = match(userAgent, BROWSERS);
  const os = match(userAgent, SYSTEMS)?.name ?? null;
  return {
    type: deviceType(userAgent, os),
    browser: browser ? `${browser.name} ${browser.version}` : null,
    os,
    label:
      browser && os
        ? `${browser.name} sur ${os}`
        : (browser?.name ?? os ?? UNKNOWN_DEVICE),
  };
};

export const toPublicSession = (
  session: Session,
  currentSessionId?: string,
) => ({
  id: session.id,
  current: session.id === currentSessionId,
  device: parseUserAgent(session.userAgent),
  userAgent: session.userAgent,
  ip: session.ip,
  location:
    session.city || session.region || session.country
      ? { city: session.city, region: session.region, country: session.country }
      : null,
  signedInAt: session.signedInAt,
  lastActiveAt: session.createdAt,
  expiresAt: session.expiresAt,
});

export type PublicSession = ReturnType<typeof toPublicSession>;
