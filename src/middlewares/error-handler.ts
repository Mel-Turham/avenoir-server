import type { NextFunction, Request, Response } from "express";
import { isProd } from "@/config/env";
import { HttpError } from "@/lib/http-error";

export const notFound = (req: Request, _res: Response, next: NextFunction) => {
  next(
    new HttpError(404, `Route introuvable : ${req.method} ${req.originalUrl}`),
  );
};

export const errorHandler = (
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction,
) => {
  const statusCode = err instanceof HttpError ? err.statusCode : 500;

  if (statusCode >= 500) {
    req.log.error({ err }, err.message);
  }

  res.status(statusCode).json({
    status: "error",
    message:
      statusCode >= 500 && isProd ? "Erreur interne du serveur" : err.message,
  });
};
