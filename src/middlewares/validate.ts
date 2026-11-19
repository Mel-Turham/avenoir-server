import type { Request, RequestHandler } from "express";
import type { ZodType } from "zod";
import { type ErrorDetail, HttpError } from "@/lib/http-error";

const SOURCES = ["body", "params", "query"] as const;

export const validate =
  (schemas: {
    body?: ZodType;
    params?: ZodType;
    query?: ZodType;
  }): RequestHandler =>
  (req, _res, next) => {
    const errors: ErrorDetail[] = [];

    for (const source of SOURCES) {
      const schema = schemas[source];
      if (!schema) continue;

      const result = schema.safeParse(req[source]);
      if (!result.success) {
        errors.push(
          ...result.error.issues.map((issue) => ({
            source,
            field: issue.path.join("."),
            message: issue.message,
          })),
        );
        continue;
      }

      // defineProperty : `req.query` est en lecture seule dans Express 5
      Object.defineProperty(req, source, {
        value: result.data,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    }

    if (errors.length > 0) {
      return next(new HttpError(422, "Données invalides", errors));
    }
    next();
  };

export const validatedQuery = <T>(req: Request): T => req.query as unknown as T;
