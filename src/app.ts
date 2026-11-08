import compression from "compression";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { json, urlencoded } from "express";
import helmet from "helmet";
import { corsOptions } from "@/config/cors";
import { env } from "@/config/env";
import { errorHandler, notFound } from "@/middlewares/error-handler";

import { requestLogger } from "@/middlewares/request-logger";
import router from "./routes";

export const app = express();

app.set("trust proxy", env.TRUST_PROXY);
app.disable("x-powered-by");

app.use(requestLogger);
app.use(cors(corsOptions));
app.use(helmet());
app.use(compression());
app.use(json({ limit: "10kb" }));

app.use(urlencoded({ extended: true, limit: "10kb" }));
app.use(cookieParser());

app.use("/api/v1", router);

app.use(notFound);
app.use(errorHandler);
