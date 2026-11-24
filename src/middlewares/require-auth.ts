import type { Request, RequestHandler } from "express";
import { HttpError } from "@/lib/http-error";
import { isSessionRevoked } from "@/lib/session-revocation";
import { sessionIdOf, verifyAccessToken } from "@/utils";

const UNAUTHORIZED = "Authentification requise";
const INVALID_SESSION = "Session invalide ou expirée";

export const bearerToken = (req: Request) =>
  req
    .get("authorization")
    ?.trim()
    .match(/^Bearer\s+"?([^\s"]+)"?$/i)?.[1];

const readSession = async (token: string) => {
  const payload = await verifyAccessToken(token);
  if (typeof payload.sub !== "string" || !payload.sub) return null;
  const sessionId = sessionIdOf(payload);
  if (isSessionRevoked(sessionId)) return null;
  return { userId: payload.sub, sessionId };
};

export const identifyUser: RequestHandler = async (req, _res, next) => {
  const token = bearerToken(req);
  if (token) {
    const session = await readSession(token).catch(() => null);
    req.userId = session?.userId;
    req.sessionId = session?.sessionId;
  }
  next();
};

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const token = bearerToken(req);

  if (!token) {
    return next(new HttpError(401, UNAUTHORIZED));
  }

  const session = await readSession(token).catch(() => null);
  if (!session) return next(new HttpError(401, INVALID_SESSION));
  req.userId = session.userId;
  req.sessionId = session.sessionId;
  next();
};
