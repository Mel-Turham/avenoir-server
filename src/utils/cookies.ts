import type { Response } from "express";
import { isProd } from "@/config/env";

export const REFRESH_COOKIE = "_Host_avenoir_refresh";

export const setRefreshCookie = (res: Response, token: string) => {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/api/v1/auth",
    maxAge: 30 * 24 * 60 * 60 * 1000,
  });
};

export const clearRefreshCookie = (res: Response) => {
  res.clearCookie(REFRESH_COOKIE, {
    path: "/api/v1/auth",
  });
};
