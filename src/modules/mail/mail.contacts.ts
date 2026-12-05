import { env } from "@/config/env";
import { logger } from "@/lib/logger";
import type { MailAccount } from "@/models";
import {
  CONTACTS_SCOPE,
  GoogleAuthRevokedError,
  googleAccessToken,
  OTHER_CONTACTS_SCOPE,
} from "@/modules/integrations/google/google.client";

type GooglePhoto = { url?: string; default?: boolean; metadata?: { primary?: boolean } };
type GooglePerson = { emailAddresses?: { value?: string }[]; photos?: GooglePhoto[] };
type GooglePage = {
  otherContacts?: GooglePerson[];
  connections?: GooglePerson[];
  nextPageToken?: string;
};

type Entry = { photos: Map<string, string>; expires: number; task: Promise<Map<string, string>> | null };

const PEOPLE_API = env.GOOGLE_PEOPLE_API_URL.replace(/\/$/, "");
const FRESH_MS = 6 * 60 * 60 * 1000;
const FAILED_RETRY_MS = 10 * 60 * 1000;
const FIRST_LOAD_WAIT_MS = 2_500;
const REQUEST_TIMEOUT_MS = 10_000;
const PAGE_SIZE = "1000";
const MAX_PAGES = 5;
const MAX_ACCOUNTS_CACHED = 2_000;

const entries = new Map<string, Entry>();

const GOOGLE_PHOTO_HOST = /(^|\.)googleusercontent\.com$/;

const photoOf = (person: GooglePerson) => {
  const photos = (person.photos ?? []).filter((p) => p.url && !p.default);
  const photo = photos.find((p) => p.metadata?.primary) ?? photos[0];
  if (!photo?.url) return null;
  try {
    const url = new URL(photo.url);
    return url.protocol === "https:" && GOOGLE_PHOTO_HOST.test(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
};

const PROFILE_SOURCES: [string, string][] = [
  ["sources", "READ_SOURCE_TYPE_CONTACT"],
  ["sources", "READ_SOURCE_TYPE_PROFILE"],
];

const fetchPeople = async (account: MailAccount, path: string, params: [string, string][], key: keyof GooglePage) => {
  const people: GooglePerson[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const url = new URL(`${PEOPLE_API}${path}`);
    for (const [name, value] of params) url.searchParams.append(name, value);
    url.searchParams.set("pageSize", PAGE_SIZE);
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${await googleAccessToken(account)}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      if (res.status === 401) throw new GoogleAuthRevokedError();
      throw new Error(`API People ${res.status}`);
    }
    const body = (await res.json()) as GooglePage;
    const list = body[key];
    if (Array.isArray(list)) people.push(...list);
    pageToken = body.nextPageToken;
    if (!pageToken) break;
  }
  return people;
};

const loadPhotos = async (account: MailAccount) => {
  const granted = new Set((account.scopes ?? "").split(/\s+/));
  const lists = await Promise.all([
    granted.has(CONTACTS_SCOPE)
      ? fetchPeople(account, "/people/me/connections", [["personFields", "emailAddresses,photos"], ...PROFILE_SOURCES], "connections")
      : [],
    granted.has(OTHER_CONTACTS_SCOPE)
      ? fetchPeople(account, "/otherContacts", [["readMask", "emailAddresses,photos"], ...PROFILE_SOURCES], "otherContacts")
      : [],
  ]);
  const photos = new Map<string, string>();
  for (const person of lists.flat()) {
    const photo = photoOf(person);
    if (!photo) continue;
    for (const address of person.emailAddresses ?? []) {
      const email = address.value?.trim().toLowerCase();
      if (email && !photos.has(email)) photos.set(email, photo);
    }
  }
  return photos;
};

const refresh = (account: MailAccount, entry: Entry) => {
  entry.task = loadPhotos(account)
    .then((photos) => {
      entry.photos = photos;
      entry.expires = Date.now() + FRESH_MS;
      return photos;
    })
    .catch((err) => {
      logger.warn({ err: err instanceof Error ? err.message : err, accountId: account.id }, "Photos des contacts Google indisponibles");
      entry.expires = Date.now() + FAILED_RETRY_MS;
      return entry.photos;
    })
    .finally(() => {
      entry.task = null;
    });
  return entry.task;
};

const withTimeout = <T>(task: Promise<T>, ms: number, fallback: T) =>
  Promise.race([task, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);

const photosOf = async (account: MailAccount) => {
  let entry = entries.get(account.id);
  if (!entry) {
    if (entries.size >= MAX_ACCOUNTS_CACHED) {
      const oldest = entries.keys().next().value;
      if (oldest) entries.delete(oldest);
    }
    entry = { photos: new Map(), expires: 0, task: null };
    entries.set(account.id, entry);
    return withTimeout(refresh(account, entry), FIRST_LOAD_WAIT_MS, entry.photos);
  }
  if (entry.expires <= Date.now() && !entry.task) void refresh(account, entry);
  return entry.task && entry.photos.size === 0 ? withTimeout(entry.task, FIRST_LOAD_WAIT_MS, entry.photos) : entry.photos;
};

export const contactPhotos = async (accounts: MailAccount[]) => {
  const merged = new Map<string, string>();
  const sources = accounts.filter((a) => a.provider === "gmail" && a.status === "active");
  for (const photos of await Promise.all(sources.map(photosOf))) {
    for (const [email, photo] of photos) if (!merged.has(email)) merged.set(email, photo);
  }
  return merged;
};

export const forgetContactPhotos = (accountId: string) => {
  entries.delete(accountId);
};
