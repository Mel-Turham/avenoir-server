import compression from "compression";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { json, urlencoded } from "express";
import helmet from "helmet";
import { corsOptions } from "@/config/cors";
import { docsEnabled, env } from "@/config/env";
import { docsRouter } from "@/docs/docs.routes";
import { errorHandler, notFound } from "@/middlewares/error-handler";

import { requestLogger } from "@/middlewares/request-logger";
import router from "./routes";

export const app = express();

app.set("trust proxy", env.TRUST_PROXY);
app.disable("x-powered-by");

app.use(requestLogger);
app.use(cors(corsOptions));
if (docsEnabled) app.use("/api/docs", docsRouter);
app.use(helmet());
app.use(compression());
app.use("/api/v1/integrations/outlook/webhook", json({ limit: "1mb" }));
app.use(json({ limit: "10kb" }));

app.use(urlencoded({ extended: true, limit: "10kb" }));
app.use(cookieParser());

app.use("/api/v1", router);

app.use(notFound);
app.use(errorHandler);
