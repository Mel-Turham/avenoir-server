import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { env } from "@/config/env";

export const generateOtp = (): string => {
  const otp = randomInt(0, 1_000_000).toString().padStart(6, "0");

  return otp;
};

export const hashOtp = (userId: string, code: string) => {
  const hmac = createHmac("sha256", env.OTP_SECRET);
  const hash = hmac.update(`${userId}:${code}`).digest("hex");
  return hash;
};
export const safeEqual = (a: string, b: string): boolean => {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  return bufferA.length === bufferB.length && timingSafeEqual(bufferA, bufferB);
};
