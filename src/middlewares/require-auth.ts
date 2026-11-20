import type { Request, RequestHandler } from "express";
import { HttpError } from "@/lib/http-error";
import { verifyAccessToken } from "@/utils";

const UNAUTHORIZED = "Authentification requise";

export const bearerToken = (req: Request) =>
  req
    .get("authorization")
    ?.trim()
    .match(/^Bearer\s+"?([^\s"]+)"?$/i)?.[1];

export const identifyUser: RequestHandler = async (req, _res, next) => {
  const token = bearerToken(req);
  if (token) {
    try {
      const payload = await verifyAccessToken(token);
      if (typeof payload.sub === "string" && payload.sub) req.userId = payload.sub;
    } catch {
      req.userId = undefined;
    }
  }
  next();
};

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const token = bearerToken(req);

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
