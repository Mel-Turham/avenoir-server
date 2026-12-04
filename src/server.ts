import { app } from "@/app";
import { client } from "@/config/db";
import { env } from "@/config/env";
import { logger } from "@/lib/logger";
import { startJobs, stopJobs } from "@/jobs";
import { stopAllImapWatchers } from "@/modules/mail/providers/imap/imap.realtime";
import { createSocketServer } from "@/socket";

const server = app.listen(env.PORT, () => {
  logger.info(`Server running at http://localhost:${env.PORT}`);
});

const io = createSocketServer(server);
startJobs();

const shutdown = (signal: string) => {
  logger.info(`${signal} reçu, arrêt du serveur...`);
  stopJobs();
  stopAllImapWatchers();
  io.close();
  server.close(async () => {
    await client.end();
    logger.info("Serveur arrêté proprement");
    process.exit(0);
  });
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

process.on("unhandledRejection", (reason) => {
  logger.error({ err: reason }, "Unhandled rejection");
});
process.on("uncaughtException", (err) => {
  logger.fatal({ err }, "Uncaught exception");
  process.exit(1);
});
