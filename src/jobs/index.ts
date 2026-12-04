import { env } from "@/config/env";
import { logger } from "@/lib/logger";
import { runCalendarSyncs } from "@/modules/integrations/calendar/calendar.sync";
import { purgeExpiredOauthStates } from "@/modules/integrations/oauth-state";
import { syncImapWatchers } from "@/modules/mail/providers/imap/imap.realtime";
import { pollMailboxes, renewMailSubscriptions } from "@/modules/mail/providers/outlook/outlook.realtime";
import {
  purgeOldNotifications,
  runDailyDigests,
  runTaskReminders,
} from "@/modules/notifications/notifications.jobs";

const TICK_MS = 60_000;
const PURGE_EVERY_TICKS = 60 * 6;

type Job = { name: string; run: () => Promise<unknown>; every: number };

const JOBS: Job[] = [
  { name: "task-reminders", run: runTaskReminders, every: 1 },
  { name: "daily-digest", run: runDailyDigests, every: 5 },
  {
    name: "notification-purge",
    run: purgeOldNotifications,
    every: PURGE_EVERY_TICKS,
  },
  { name: "google-calendar-sync", run: runCalendarSyncs, every: 1 },
  { name: "oauth-state-purge", run: purgeExpiredOauthStates, every: 60 },
  { name: "outlook-mail-poll", run: pollMailboxes, every: 1 },
  { name: "outlook-mail-subscriptions", run: renewMailSubscriptions, every: 60 },
  { name: "imap-mail-watchers", run: syncImapWatchers, every: 1 },
];

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;
let tick = 0;

const runTick = async () => {
  if (running) return;
  running = true;
  try {
    for (const job of JOBS) {
      if (tick % job.every !== 0) continue;
      try {
        await job.run();
      } catch (err) {
        logger.error({ err, job: job.name }, "Tâche planifiée échouée");
      }
    }
  } finally {
    tick += 1;
    running = false;
  }
};

export const startJobs = () => {
  if (!env.JOBS_ENABLED || env.NODE_ENV === "test" || timer) return;
  timer = setInterval(runTick, TICK_MS);
  setTimeout(runTick, 5_000);
  logger.info("Tâches planifiées démarrées (rappels, résumé quotidien)");
};

export const stopJobs = () => {
  if (timer) clearInterval(timer);
  timer = null;
};
