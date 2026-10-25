import compression from "compression";
import cors from "cors";
import express, { json, urlencoded } from "express";
import helmet from "helmet";
import { corsOptions } from "@/config/cors";
import { env } from "@/config/env";
import { errorHandler, notFound } from "@/middlewares/error-handler";
import { apiLimiter } from "@/middlewares/rate-limit";
import { requestLogger } from "@/middlewares/request-logger";
import router from "@/routes";

export const app = express();

app.set("trust proxy", env.TRUST_PROXY);
app.disable("x-powered-by");

app.use(requestLogger);
app.use(helmet());
app.use(cors(corsOptions));
app.use(compression());
app.use(json({ limit: "1mb" }));
app.use(urlencoded({ extended: true, limit: "1mb" }));

app.use("/api/v1", apiLimiter, router);

app.use(notFound);
app.use(errorHandler);
