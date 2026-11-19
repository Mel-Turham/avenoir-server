import { Router } from "express";
import helmet from "helmet";
import { buildOpenApiDocument } from "@/docs/openapi";

const SCALAR_VERSION = "1.76.4";
const SCALAR_URL = `https://cdn.jsdelivr.net/npm/@scalar/api-reference@${SCALAR_VERSION}/dist/browser/standalone.js`;

const configuration = JSON.stringify({
  theme: "default",
  layout: "modern",
  hideDownloadButton: false,
  defaultHttpClient: { targetKey: "js", clientKey: "fetch" },
});

const page = `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Avenoir API</title>
  </head>
  <body>
    <script id="api-reference" data-url="/api/docs/openapi.json" data-configuration='${configuration}'></script>
    <script src="${SCALAR_URL}"></script>
  </body>
</html>`;

const document = buildOpenApiDocument();

export const docsRouter = Router();

docsRouter.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "https://cdn.jsdelivr.net"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.scalar.com"],
        fontSrc: ["'self'", "data:", "https://fonts.scalar.com"],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: ["'self'"],
        workerSrc: ["'self'", "blob:"],
        upgradeInsecureRequests: null,
      },
    },
  }),
);

docsRouter.get("/openapi.json", (_req, res) => {
  res.json(document);
});

docsRouter.get("/", (_req, res) => {
  res.type("html").send(page);
});
