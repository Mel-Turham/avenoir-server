import { timingSafeEqual } from "node:crypto";
import { and, eq, inArray, isNull, lt, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/config/db";
import { env } from "@/config/env";
import { logger } from "@/lib/logger";
import { emitToUser } from "@/lib/realtime";
import { type MailAccount, mailAccounts } from "@/models";
import {
  graphApi,
  OutlookApiError,
  outlookMailEnabled,
  outlookWebhookEnabled,
} from "@/modules/integrations/outlook/outlook.client";
import { markAccountFailed } from "@/modules/mail/mail.account";
import { type GraphMessage, type GraphPage, SUMMARY_FIELDS, toMailSummary } from "@/modules/mail/mail.mapper";
import { resolveInboxId } from "@/modules/mail/mail.service";
import { isOnline } from "@/socket/presence";
import { generateToken, hashToken } from "@/utils";

const HOUR_MS = 60 * 60 * 1000;
const SUBSCRIPTION_LIFETIME_MS = 72 * HOUR_MS;
const RENEW_BEFORE_MS = 24 * HOUR_MS;
const MAX_RECEIVED_EVENTS = 20;
const MAX_DELTA_PAGES = 5;
const MAX_POLLED_ACCOUNTS = 100;
const CLOCK_SKEW_MS = 30_000;
const STALE_POLL_MS = 5 * 60_000;
const DELTA_PATH = "/me/mailFolders/inbox/messages/delta";
const PAGE_SIZE = "odata.maxpagesize=50";

const sameHash = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const reportFailure = async (account: MailAccount, err: unknown, message: string) => {
  if (await markAccountFailed(account, err)) return;
  logger.warn({ err: err instanceof Error ? err.message : err, accountId: account.id }, message);
};

type Changes = { received: GraphMessage[]; changed: Set<string>; removed: Set<string> };

const emitChanges = (account: MailAccount, { received, changed, removed }: Changes) => {
  for (const message of received.slice(0, MAX_RECEIVED_EVENTS)) {
    changed.delete(message.id);
    emitToUser(account.userId, "mail:received", { message: toMailSummary(message) });
  }
  for (const message of received.slice(MAX_RECEIVED_EVENTS)) changed.add(message.id);
  for (const id of removed) changed.delete(id);
  if (changed.size > 0 || removed.size > 0) {
    emitToUser(account.userId, "mail:changed", { ids: [...changed], removed: [...removed] });
  }
};

const toIsoSeconds = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, "Z");

export const ensureMailSubscription = async (account: MailAccount, { force = false } = {}) => {
  if (!outlookWebhookEnabled) return;
  const now = Date.now();
  const fresh =
    account.subscriptionId &&
    account.subscriptionExpiresAt &&
    account.subscriptionExpiresAt.getTime() - RENEW_BEFORE_MS > now;
  if (fresh && !force) return;

  const expiresAt = new Date(now + SUBSCRIPTION_LIFETIME_MS);
  if (account.subscriptionId && !force) {
    try {
      await graphApi(account, `/subscriptions/${encodeURIComponent(account.subscriptionId)}`, {
        method: "PATCH",
        body: { expirationDateTime: expiresAt.toISOString() },
      });
      account.subscriptionExpiresAt = expiresAt;
      await db.update(mailAccounts).set({ subscriptionExpiresAt: expiresAt }).where(eq(mailAccounts.id, account.id));
      return;
    } catch (err) {
      if (!(err instanceof OutlookApiError) || err.status !== 404) throw err;
    }
  }

  if (account.subscriptionId) await deleteMailSubscription(account);
  const secret = generateToken();
  const created = await graphApi<{ id: string; expirationDateTime?: string }>(account, "/subscriptions", {
    method: "POST",
    body: {
      changeType: "created,updated,deleted",
      notificationUrl: env.OUTLOOK_WEBHOOK_URL,
      resource: "me/messages",
      expirationDateTime: expiresAt.toISOString(),
      clientState: secret,
      latestSupportedTlsVersion: "v1_2",
    },
  });
  const values = {
    subscriptionId: created.id,
    subscriptionSecretHash: hashToken(secret),
    subscriptionExpiresAt: created.expirationDateTime ? new Date(created.expirationDateTime) : expiresAt,
  };
  Object.assign(account, values);
  await db.update(mailAccounts).set(values).where(eq(mailAccounts.id, account.id));
};

export const deleteMailSubscription = async (account: MailAccount) => {
  if (!account.subscriptionId) return;
  await graphApi(account, `/subscriptions/${encodeURIComponent(account.subscriptionId)}`, { method: "DELETE" }).catch(
    () => undefined,
  );
};

export const startMailRealtime = (account: MailAccount) => {
  ensureMailSubscription(account, { force: true }).catch((err) =>
    reportFailure(account, err, "Abonnement Outlook impossible"),
  );
};

export const renewMailSubscriptions = async () => {
  if (!outlookWebhookEnabled) return 0;
  const due = await db
    .select()
    .from(mailAccounts)
    .where(
      and(
        eq(mailAccounts.status, "active"),
        or(
          isNull(mailAccounts.subscriptionExpiresAt),
          lt(mailAccounts.subscriptionExpiresAt, new Date(Date.now() + RENEW_BEFORE_MS)),
        ),
      ),
    )
    .limit(50);
  for (const account of due) {
    try {
      await ensureMailSubscription(account);
    } catch (err) {
      await reportFailure(account, err, "Renouvellement de l'abonnement Outlook échoué");
    }
  }
  return due.length;
};

const notificationSchema = z.object({
  value: z
    .array(
      z.object({
        subscriptionId: z.string().min(1).max(255),
        clientState: z.string().max(255).optional(),
        changeType: z.string().max(64),
        resourceData: z.object({ id: z.string().min(1).max(1024) }).optional(),
      }),
    )
    .max(1000),
});

const fetchSummary = (account: MailAccount, id: string) =>
  graphApi<GraphMessage>(account, `/me/messages/${encodeURIComponent(id)}`, {
    query: { $select: SUMMARY_FIELDS },
  }).catch(() => null);

export const handleMailNotifications = async (payload: unknown) => {
  const parsed = notificationSchema.safeParse(payload);
  if (!parsed.success) return;

  const bySubscription = new Map<string, z.infer<typeof notificationSchema>["value"]>();
  for (const notification of parsed.data.value) {
    const list = bySubscription.get(notification.subscriptionId) ?? [];
    list.push(notification);
    bySubscription.set(notification.subscriptionId, list);
  }
  if (bySubscription.size === 0) return;

  const accounts = await db
    .select()
    .from(mailAccounts)
    .where(and(inArray(mailAccounts.subscriptionId, [...bySubscription.keys()]), eq(mailAccounts.status, "active")));

  for (const account of accounts) {
    const secretHash = account.subscriptionSecretHash;
    const notifications = (bySubscription.get(account.subscriptionId ?? "") ?? []).filter(
      (n) => secretHash && n.clientState && sameHash(hashToken(n.clientState), secretHash),
    );
    if (notifications.length === 0 || !isOnline(account.userId)) continue;

    try {
      const created = new Set<string>();
      const changes: Changes = { received: [], changed: new Set(), removed: new Set() };
      for (const n of notifications) {
        const id = n.resourceData?.id;
        if (!id) continue;
        if (n.changeType === "deleted") changes.removed.add(id);
        else if (n.changeType === "created") created.add(id);
        else changes.changed.add(id);
      }

      if (created.size > 0) {
        const inboxId = await resolveInboxId(account);
        const summaries = await Promise.all([...created].slice(0, MAX_RECEIVED_EVENTS).map((id) => fetchSummary(account, id)));
        for (const message of summaries) {
          if (message && !message.isDraft && message.parentFolderId === inboxId) changes.received.push(message);
          else if (message) changes.changed.add(message.id);
        }
        for (const id of [...created].slice(MAX_RECEIVED_EVENTS)) changes.changed.add(id);
      }
      emitChanges(account, changes);
    } catch (err) {
      await reportFailure(account, err, "Notification Outlook non traitée");
    }
  }
};

const isExpiredDelta = (err: unknown) =>
  err instanceof OutlookApiError &&
  (err.status === 410 || err.code === "SyncStateNotFound" || err.code === "SyncStateInvalid");

const startDelta = async (account: MailAccount, startedAt: Date) => {
  let next: string | undefined = DELTA_PATH;
  let query: Record<string, string> | undefined = {
    $select: SUMMARY_FIELDS,
    $filter: `receivedDateTime ge ${toIsoSeconds(startedAt)}`,
  };
  for (let page = 0; next && page < MAX_DELTA_PAGES * 2; page += 1) {
    const result: GraphPage<GraphMessage> = await graphApi<GraphPage<GraphMessage>>(account, next, {
      query,
      prefer: [PAGE_SIZE],
    });
    if (result["@odata.deltaLink"]) return result["@odata.deltaLink"];
    next = result["@odata.nextLink"];
    query = undefined;
  }
  return next ?? null;
};

const pollAccount = async (account: MailAccount) => {
  const startedAt = new Date();
  const stale = !account.polledAt || startedAt.getTime() - account.polledAt.getTime() > STALE_POLL_MS;
  if (!account.deltaLink || stale) {
    const deltaLink = await startDelta(account, startedAt);
    await db.update(mailAccounts).set({ deltaLink, polledAt: startedAt }).where(eq(mailAccounts.id, account.id));
    return;
  }

  const items: GraphMessage[] = [];
  let next: string | undefined = account.deltaLink;
  let deltaLink: string | undefined;
  for (let page = 0; next && page < MAX_DELTA_PAGES; page += 1) {
    let result: GraphPage<GraphMessage>;
    try {
      result = await graphApi<GraphPage<GraphMessage>>(account, next, { prefer: [PAGE_SIZE] });
    } catch (err) {
      if (!isExpiredDelta(err)) throw err;
      await db.update(mailAccounts).set({ deltaLink: null }).where(eq(mailAccounts.id, account.id));
      return;
    }
    items.push(...(result.value ?? []));
    next = result["@odata.nextLink"];
    deltaLink = result["@odata.deltaLink"];
  }
  await db
    .update(mailAccounts)
    .set({ deltaLink: deltaLink ?? next ?? account.deltaLink, polledAt: startedAt })
    .where(eq(mailAccounts.id, account.id));

  const since = (account.polledAt?.getTime() ?? startedAt.getTime()) - CLOCK_SKEW_MS;
  const changes: Changes = { received: [], changed: new Set(), removed: new Set() };
  for (const item of items) {
    if (item["@removed"]) {
      changes.removed.add(item.id);
      continue;
    }
    const receivedAt = item.receivedDateTime ? Date.parse(item.receivedDateTime) : Number.NaN;
    if (!item.isRead && !item.isDraft && receivedAt > since) changes.received.push(item);
    else changes.changed.add(item.id);
  }
  emitChanges(account, changes);
};

export const pollMailboxes = async () => {
  if (!outlookMailEnabled || outlookWebhookEnabled) return 0;
  const candidates = await db
    .select({ id: mailAccounts.id, userId: mailAccounts.userId })
    .from(mailAccounts)
    .where(and(eq(mailAccounts.status, "active"), eq(mailAccounts.provider, "outlook")));
  const online = candidates.filter((c) => isOnline(c.userId)).slice(0, MAX_POLLED_ACCOUNTS);
  if (online.length === 0) return 0;

  const accounts = await db
    .select()
    .from(mailAccounts)
    .where(inArray(mailAccounts.id, online.map((c) => c.id)));
  for (const account of accounts) {
    try {
      await pollAccount(account);
    } catch (err) {
      await reportFailure(account, err, "Relève Outlook échouée");
    }
  }
  return accounts.length;
};
