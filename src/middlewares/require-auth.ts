import type { RequestHandler } from "express";
import { HttpError } from "@/lib/http-error";
import { verifyAccessToken } from "@/utils";

const UNAUTHORIZED = "Authentification requise";

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const match = req
    .get("authorization")
    ?.trim()
    .match(/^Bearer\s+"?([^\s"]+)"?$/i);
  const token = match?.[1];

  if (!token) {
    return next(new HttpError(401, UNAUTHORIZED));
  }

  try {
    const payload = await verifyAccessToken(token);
    if (typeof payload.sub !== "string" || !payload.sub) {
      return next(new HttpError(401, UNAUTHORIZED));
    }
    req.userId = payload.sub;
    next();
  } catch {
    next(new HttpError(401, "Session invalide ou expirée"));
  }
};
