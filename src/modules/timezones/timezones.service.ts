import { pageMeta, pageOffset } from "@/lib/pagination";
import type { TimezoneListQuery } from "@/modules/timezones/timezones.schema";

export type Timezone = {
  id: string;
  city: string;
  region: string | null;
  name: string;
  abbreviation: string | null;
  offset: number;
  offsetLabel: string;
  label: string;
};

type IndexedTimezone = { timezone: Timezone; haystack: string; keys: string[] };

const REFRESH_MS = 60 * 60 * 1000;

const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[’']/g, " ")
    .toLowerCase();

const zoneName = (
  timeZone: string,
  style: "longOffset" | "short" | "longGeneric",
  locale: string,
) =>
  new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: style })
    .formatToParts(new Date())
    .find((part) => part.type === "timeZoneName")?.value ?? "";

const parseOffset = (value: string) => {
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(value);
  if (!match) return 0;
  const [, sign, hours, minutes] = match;
  const seconds = Number(hours) * 3600 + Number(minutes) * 60;
  return sign === "-" ? -seconds : seconds;
};

const formatOffset = (seconds: number) => {
  const sign = seconds < 0 ? "-" : "+";
  const total = Math.abs(seconds) / 60;
  const hours = String(Math.floor(total / 60)).padStart(2, "0");
  const minutes = String(total % 60).padStart(2, "0");
  return `${sign}${hours}:${minutes}`;
};

const shortOffset = (seconds: number) => {
  const sign = seconds < 0 ? "-" : "+";
  const total = Math.abs(seconds) / 60;
  const minutes = total % 60;
  return `${sign}${Math.floor(total / 60)}${minutes ? `:${minutes}` : ""}`;
};

const abbreviationOf = (timeZone: string) => {
  for (const locale of ["en-US", "en-GB"]) {
    const value = zoneName(timeZone, "short", locale);
    if (/^[A-Z]{2,5}$/.test(value)) return value;
  }
  return null;
};

const describe = (id: string) => {
  const parts = id.split("/");
  const city = (parts.at(-1) ?? id).replaceAll("_", " ");
  const region = parts.length > 1 ? (parts[0] ?? null) : null;
  return { city, region, name: zoneName(id, "longGeneric", "fr-FR") };
};

const zoneIds = () => {
  const ids = Intl.supportedValuesOf("timeZone").filter(
    (id) => !id.startsWith("Etc/"),
  );
  return ids.includes("UTC") ? ids : [...ids, "UTC"];
};

const STATIC = zoneIds().map((id) => ({ id, ...describe(id) }));

const build = (): IndexedTimezone[] =>
  STATIC.map(({ id, city, region, name }) => {
    const offset = parseOffset(zoneName(id, "longOffset", "en-US"));
    const offsetLabel = formatOffset(offset);
    const abbreviation = abbreviationOf(id);
    const timezone: Timezone = {
      id,
      city,
      region,
      name,
      abbreviation,
      offset,
      offsetLabel,
      label: `(UTC${offsetLabel}) ${city}`,
    };
    const haystack = normalize(
      [
        id,
        id.replaceAll("_", " "),
        city,
        name,
        abbreviation ?? "",
        `utc${offsetLabel}`,
        `utc${shortOffset(offset)}`,
        `gmt${shortOffset(offset)}`,
      ].join(" "),
    );
    const keys = [id, city, abbreviation ?? ""].map(normalize);
    return { timezone, haystack, keys };
  }).sort(
    (a, b) =>
      a.timezone.offset - b.timezone.offset ||
      a.timezone.id.localeCompare(b.timezone.id),
  );

let index = build();
setInterval(() => {
  index = build();
}, REFRESH_MS).unref();

export const listTimezonesService = ({
  search,
  ...page
}: TimezoneListQuery) => {
  const tokens = search ? normalize(search).split(/\s+/).filter(Boolean) : [];
  const query = tokens.join(" ");
  const rank = ({ keys }: IndexedTimezone) =>
    keys.includes(query)
      ? 0
      : keys.some((key) => key.startsWith(query))
        ? 1
        : 2;
  const matches = tokens.length
    ? index
        .filter(({ haystack }) => tokens.every((t) => haystack.includes(t)))
        .map((entry) => ({ entry, rank: rank(entry) }))
        .sort((a, b) => a.rank - b.rank)
        .map(({ entry }) => entry)
    : index;
  const offset = pageOffset(page);
  return {
    timezones: matches
      .slice(offset, offset + page.limit)
      .map(({ timezone }) => timezone),
    pagination: pageMeta(page, matches.length),
  };
};
