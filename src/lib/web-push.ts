import webpush, { WebPushError } from "web-push";
import { env } from "@/config/env";
import { logger } from "@/lib/logger";

const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
];

export const isAllowedPushEndpoint = (endpoint: string) => {
  try {
    const url = new URL(endpoint);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      (url.port === "" || url.port === "443") &&
      PUSH_HOSTS.some((host) => host.test(url.hostname))
    );
  } catch {
    return false;
  }
};

const configured = Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT);

if (configured) {
  webpush.setVapidDetails(
    env.VAPID_SUBJECT as string,
    env.VAPID_PUBLIC_KEY as string,
    env.VAPID_PRIVATE_KEY as string,
  );
} else {
  logger.warn("Web Push désactivé : VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY et VAPID_SUBJECT sont requis");
}

export const webPushEnabled = configured;
export const vapidPublicKey = configured ? (env.VAPID_PUBLIC_KEY ?? null) : null;

export type PushTarget = { endpoint: string; p256dh: string; auth: string };

export type PushMessage = {
  title: string;
  body: string;
  url: string;
  tag: string;
  notificationId: string;
  kind: string;
};

export type PushResult = "sent" | "gone" | "failed";

export const sendPush = async (target: PushTarget, message: PushMessage): Promise<PushResult> => {
  if (!configured || !isAllowedPushEndpoint(target.endpoint)) return "gone";
  try {
    await webpush.sendNotification(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      JSON.stringify(message),
      {
        TTL: 60 * 60 * 24,
        urgency: "normal",
        topic: message.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || undefined,
        timeout: 10_000,
      },
    );
    return "sent";
  } catch (err) {
    if (err instanceof WebPushError && (err.statusCode === 404 || err.statusCode === 410)) {
      return "gone";
    }
    logger.warn({ err: err instanceof Error ? err.message : err }, "Envoi Web Push échoué");
    return "failed";
  }
};
