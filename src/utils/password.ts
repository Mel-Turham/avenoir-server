import argon2 from "argon2";
import { logger } from "@/lib/logger";

export async function hashPassword(password: string): Promise<string> {
  try {
    const hash = await argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
    return hash;
  } catch (error) {
    logger.error({ error }, "Failed to hash password");
    throw error;
  }
}

export async function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  try {
    const isVerified = await argon2.verify(hash, password);
    return isVerified;
  } catch (error) {
    logger.error({ error }, "Failed to verify password");
    return false;
  }
}
