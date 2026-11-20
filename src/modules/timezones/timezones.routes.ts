import { type Request, type Response, Router } from "express";
import { sendSuccessResponse } from "@/lib/api-response";
import { validate, validatedQuery } from "@/middlewares/validate";
import {
  type TimezoneListQuery,
  timezoneListQuerySchema,
} from "@/modules/timezones/timezones.schema";
import { listTimezonesService } from "@/modules/timezones/timezones.service";

export const timezonesRouter = Router();

timezonesRouter.get(
  "/",
  validate({ query: timezoneListQuerySchema }),
  (req: Request, res: Response) => {
    res.set("Cache-Control", "public, max-age=3600");
    return sendSuccessResponse(
      res,
      listTimezonesService(validatedQuery<TimezoneListQuery>(req)),
    );
  },
);
