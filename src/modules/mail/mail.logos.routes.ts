import { type Request, type Response, Router } from "express";
import { isValidHostname } from "@/lib/network-guard";
import { mailLogoLimiter } from "@/middlewares/rate-limit";
import { getSenderLogo } from "@/modules/mail/mail.logos";

const DAY_SECONDS = 24 * 60 * 60;

const senderLogoController = async (req: Request, res: Response) => {
  const domain = String(req.params.domain ?? "").toLowerCase();
  const lookup = isValidHostname(domain) ? await getSenderLogo(domain) : { status: "unknown" as const };
  res.set("Cross-Origin-Resource-Policy", "cross-origin");
  if (lookup.status !== "found") {
    res.set("Cache-Control", lookup.status === "missing" ? `public, max-age=${DAY_SECONDS}` : "no-store");
    return res.status(404).end();
  }
  res.set({
    "Content-Type": lookup.logo.contentType,
    "Content-Length": String(lookup.logo.bytes.byteLength),
    "Cache-Control": `public, max-age=${DAY_SECONDS}`,
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "X-Content-Type-Options": "nosniff",
  });
  return res.end(lookup.logo.bytes);
};

export const mailLogosRouter = Router();
mailLogosRouter.get("/:domain", mailLogoLimiter, senderLogoController);
