import type { NextFunction, Request, Response } from "express";
import { isProd } from "@/config/env";
import { type ErrorDetail, HttpError } from "@/lib/http-error";

export const notFound = (req: Request, _res: Response, next: NextFunction) => {
  next(
    new HttpError(404, `Route introuvable : ${req.method} ${req.originalUrl}`),
  );
};

const PG_UNIQUE = "23505";
const INTERNAL_MESSAGE = "Erreur interne du serveur";

type HttpErrorResponse = {
  status: number;
  message: string;
  errors?: ErrorDetail[];
};

const isObject = (err: unknown): err is Record<string, unknown> =>
  typeof err === "object" && err !== null;

const getPgCode = (err: unknown): string | undefined => {
  if (!isObject(err)) return undefined;
  if (typeof err.code === "string") return err.code;
  if (isObject(err.cause) && typeof err.cause.code === "string") {
    return err.cause.code;
  }
  return undefined;
};

const getHttpStatus = (err: unknown): number | undefined => {
  if (!isObject(err)) return undefined;
  const { status } = err;
  return typeof status === "number" && status >= 400 && status <= 599
    ? status
    : undefined;
};

export const toHttpError = (err: unknown): HttpErrorResponse => {
  if (err instanceof HttpError) {
    return {
      status: err.statusCode,
      message: err.message,
      errors: err.errors,
    };
  }

  if (getPgCode(err) === PG_UNIQUE) {
    return { status: 409, message: "Cette ressource existe déjà" };
  }

  const status = getHttpStatus(err);
  if (status && err instanceof Error) {
    return { status, message: err.message };
  }

  return { status: 500, message: INTERNAL_MESSAGE };
};

export const errorHandler = (
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (res.headersSent) return next(err);

  const { status, message, errors } = toHttpError(err);

  if (status >= 500) {
    req.log.error(
      { err },
      err instanceof Error ? err.message : "Unknown error",
    );
  }

  res.status(status).json({
    status: "error",
    message: status >= 500 && isProd ? INTERNAL_MESSAGE : message,
    ...(errors && { errors }),
  });
};
