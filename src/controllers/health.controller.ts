import { sql } from "drizzle-orm";
import type { Request, Response } from "express";
import { db } from "@/config/db";

export const getHealth = (_req: Request, res: Response) => {
  res.json({
    status: "OK",
    message: "Service is healthy",
    uptime: process.uptime(),
  });
};

export const getDatabaseHealth = async (_req: Request, res: Response) => {
  try {
    await db.execute(sql`select 1`);
    res.json({ status: "OK", database: "up" });
  } catch {
    res.status(503).json({ status: "error", database: "down" });
  }
};
