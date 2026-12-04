import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}

export class UnsafeHostError extends Error {
  constructor(public readonly host: string) {
    super(`Hôte non autorisé : ${host}`);
    this.name = "UnsafeHostError";
  }
}

const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/i;

export const isValidHostname = (host: string) => HOSTNAME.test(host);

export const isPublicAddress = (address: string) => {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6) return !blocked.check(address, "ipv6");
  return false;
};

export const resolvePublicHost = async (host: string) => {
  if (!isValidHostname(host)) throw new UnsafeHostError(host);
  const addresses = await lookup(host, { all: true, verbatim: true }).catch(() => []);
  if (addresses.length === 0 || addresses.some((a) => !isPublicAddress(a.address))) {
    throw new UnsafeHostError(host);
  }
  return addresses;
};

type PublicFetchOptions = { timeoutMs?: number; maxBytes?: number; accept?: string; maxRedirects?: number };

const assertPublicUrl = async (url: URL) => {
  if (url.protocol !== "https:" || url.port || url.username || url.password) throw new UnsafeHostError(url.host);
  await resolvePublicHost(url.hostname);
};

const readLimited = async (body: ReadableStream<Uint8Array>, maxBytes: number) => {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
};

export const fetchPublicBytes = async (
  target: string,
  { timeoutMs = 4_000, maxBytes = 100_000, accept = "*/*", maxRedirects = 0 }: PublicFetchOptions = {},
) => {
  const signal = AbortSignal.timeout(timeoutMs);
  let url = new URL(target);
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    await assertPublicUrl(url);
    const res = await fetch(url, { redirect: "manual", headers: { accept }, signal });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      url = new URL(location, url);
      continue;
    }
    if (res.status !== 200 || !res.body) {
      await res.body?.cancel();
      return null;
    }
    const bytes = await readLimited(res.body, maxBytes);
    return bytes ? { bytes, contentType: res.headers.get("content-type") ?? "", url } : null;
  }
  return null;
};

export const fetchPublicText = async (target: string, options: PublicFetchOptions = {}) => {
  const result = await fetchPublicBytes(target, { accept: "application/xml, text/xml", ...options });
  return result ? result.bytes.toString("utf8") : null;
};
