import { isIP } from "node:net";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import maxmind from "maxmind";
import { logger } from "@/lib/logger";

type DbipCity = {
  city?: string;
  state1?: string;
  country_code?: string;
};

export type IpLocation = {
  city: string | null;
  region: string | null;
  country: string | null;
};

const databaseDir = () =>
  dirname(createRequire(import.meta.url).resolve("@ip-location-db/dbip-city-mmdb/package.json"));

type CityReader = Awaited<ReturnType<typeof maxmind.open>>;

const readers = new Map<4 | 6, Promise<CityReader | null>>();

const reader = (version: 4 | 6) => {
  let pending = readers.get(version);
  if (!pending) {
    pending = maxmind
      .open(join(databaseDir(), `dbip-city-ipv${version}.mmdb`))
      .catch((err) => {
        logger.warn({ err: err instanceof Error ? err.message : err }, "Base de géolocalisation IP indisponible");
        return null;
      });
    readers.set(version, pending);
  }
  return pending;
};

const normalize = (ip: string) => ip.trim().replace(/^::ffff:/i, "");

const orNull = (value: string | undefined) => value?.trim() || null;

export const locateIp = async (raw: string | null | undefined): Promise<IpLocation | null> => {
  if (!raw) return null;
  const ip = normalize(raw);
  const version = isIP(ip);
  if (version !== 4 && version !== 6) return null;
  try {
    const found = (await reader(version))?.get(ip) as DbipCity | null | undefined;
    if (!found) return null;
    const location = {
      city: orNull(found.city),
      region: orNull(found.state1),
      country: orNull(found.country_code),
    };
    return location.city || location.region || location.country ? location : null;
  } catch {
    return null;
  }
};
