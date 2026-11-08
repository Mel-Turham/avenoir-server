import { jwtVerify, SignJWT } from "jose";
import { env } from "@/config/env";

const SECRET = new TextEncoder().encode(env.JWT_ACCESS_TOKEN_SECRET);

export const signAccessToken = async (userId: string) =>
  new SignJWT({})
    .setProtectedHeader({
      alg: "HS256",
    })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(env.JWT_ACCESS_TOKEN_EXPIRES_IN)
    .sign(SECRET);

export const verifyAccessToken = async (token: string) => {
  const { payload } = await jwtVerify(token, SECRET, {
    algorithms: ["HS256"],
  });
  return payload;
};
