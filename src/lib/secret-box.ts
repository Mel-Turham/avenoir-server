import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "@/config/env";

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";

const loadKey = () => {
  if (!env.INTEGRATIONS_ENCRYPTION_KEY) return null;
  const key = Buffer.from(env.INTEGRATIONS_ENCRYPTION_KEY, "base64");
  if (key.length !== 32) {
    throw new Error(
      "INTEGRATIONS_ENCRYPTION_KEY doit faire 32 octets encodés en base64",
    );
  }
  return key;
};

const key = loadKey();

export const secretBoxEnabled = key !== null;

const requireKey = () => {
  if (!key) throw new Error("Chiffrement des intégrations non configuré");
  return key;
};

export const sealSecret = (plain: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, requireKey(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    VERSION,
    iv.toString("base64url"),
    tag.toString("base64url"),
    data.toString("base64url"),
  ].join(".");
};

export const openSecret = (sealed: string) => {
  const [version, iv, tag, data] = sealed.split(".");
  if (version !== VERSION || !iv || !tag || !data)
    throw new Error("Secret illisible");
  const decipher = createDecipheriv(
    ALGORITHM,
    requireKey(),
    Buffer.from(iv, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(data, "base64url")),
    decipher.final(),
  ]).toString("utf8");
};
