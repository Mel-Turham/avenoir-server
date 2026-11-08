import { sql } from "drizzle-orm";
import type { Request, Response } from "express";
import { db } from "@/config/db";
import { logger } from "@/lib/logger";

export const getHealth = (_req: Request, res: Response) => {
  return res.status(200).json({
    status: "ok",
    message: "Service is healthy",
    uptime: process.uptime(),
  });
};

export const getDatabaseHealth = async (_req: Request, res: Response) => {
  try {
    await db.execute(sql`SELECT 1`);

    return res.status(200).json({
      status: "ok",
      database: "up",
    });
  } catch (error) {
    logger.error({ err: error }, "Database health check failed");

    return res.status(503).json({
      status: "error",
      database: "down",
    });
  }
};
