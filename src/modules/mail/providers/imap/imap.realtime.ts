import { and, eq, inArray } from "drizzle-orm";
import type { ImapFlow } from "imapflow";
import { db } from "@/config/db";
import { logger } from "@/lib/logger";
import { type MailAccount, mailAccounts } from "@/models";
import { markAccountFailed } from "@/modules/mail/mail.account";
import { emitMailChanged, emitMailReceived } from "@/modules/mail/mail.events";
import {
  classifyMailError,
  closeImap,
  createImapClient,
  credentialsOf,
  imapAuthMessage,
} from "@/modules/mail/providers/imap/imap.connection";
import { encodeMessageId } from "@/modules/mail/providers/imap/imap.ids";
import { SUMMARY_QUERY } from "@/modules/mail/providers/imap/imap.mapper";
import { summarize } from "@/modules/mail/providers/imap/imap.summaries";
import { isOnline } from "@/socket/presence";

const INBOX = "INBOX";
const WATCHED_PROVIDERS: MailAccount["provider"][] = ["imap", "gmail"];
const MAX_WATCHERS = 300;
const MAX_RECEIVED_EMITS = 20;
const FLUSH_DELAY_MS = 400;
const IDLE_RESTART_MS = 4 * 60_000;
const IDLE_START_MS = 1_000;
const BASE_COOLDOWN_MS = 30_000;
const MAX_COOLDOWN_MS = 30 * 60_000;

type Watcher = {
  account: MailAccount;
  client: ImapFlow | null;
  stopped: boolean;
  uidValidity: bigint;
  known: Set<number>;
  lastUid: number;
  expunged: boolean;
  changedSeqs: Set<number>;
  changedUids: Set<number>;
  timer: ReturnType<typeof setTimeout> | null;
  queue: Promise<void>;
};

const watchers = new Map<string, Watcher>();
const failures = new Map<string, { attempts: number; retryAt: number }>();

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

const messageId = (watcher: Watcher, uid: number) =>
  encodeMessageId({ path: INBOX, uidValidity: String(watcher.uidValidity), uid });

const shutdown = (watcher: Watcher) => {
  watcher.stopped = true;
  if (watcher.timer) clearTimeout(watcher.timer);
  watcher.timer = null;
  const client = watcher.client;
  watcher.client = null;
  if (client) client.logout().catch(() => client.close());
  if (watchers.get(watcher.account.id) === watcher) watchers.delete(watcher.account.id);
};

const fail = async (watcher: Watcher, err: unknown) => {
  if (watcher.stopped) return;
  shutdown(watcher);
  const { account } = watcher;
  if (classifyMailError(err) === "auth") {
    failures.delete(account.id);
    closeImap(account.id);
    await markAccountFailed(account, "revoked", imapAuthMessage(account, err)).catch(() => undefined);
    return;
  }
  const attempts = (failures.get(account.id)?.attempts ?? 0) + 1;
  const cooldown = Math.min(MAX_COOLDOWN_MS, BASE_COOLDOWN_MS * 2 ** (attempts - 1));
  failures.set(account.id, { attempts, retryAt: Date.now() + cooldown });
  logger.warn({ accountId: account.id, attempts, err: errorMessage(err) }, "Surveillance IMAP interrompue");
};

const enqueue = (watcher: Watcher, task: (client: ImapFlow) => Promise<void>) => {
  watcher.queue = watcher.queue
    .then(async () => {
      if (watcher.stopped || !watcher.client) return;
      await task(watcher.client);
    })
    .catch((err) => fail(watcher, err));
};

const currentUids = async (client: ImapFlow) => {
  const found = await client.search({ all: true }, { uid: true });
  return new Set(found || []);
};

const emitReceived = async (watcher: Watcher, client: ImapFlow, uids: number[]) => {
  const latest = uids.sort((a, b) => a - b).slice(-MAX_RECEIVED_EMITS);
  if (latest.length === 0) return;
  const messages = await client.fetchAll(latest, SUMMARY_QUERY, { uid: true });
  messages.sort((a, b) => a.uid - b.uid);
  for (const summary of await summarize(client, messages, INBOX, watcher.uidValidity)) {
    emitMailReceived(watcher.account, summary);
  }
};

const reconcile = async (watcher: Watcher, client: ImapFlow) => {
  const removed: number[] = [];
  let added: number[];
  if (watcher.expunged) {
    watcher.expunged = false;
    const current = await currentUids(client);
    for (const uid of watcher.known) if (!current.has(uid)) removed.push(uid);
    added = [...current].filter((uid) => !watcher.known.has(uid) && uid > watcher.lastUid);
    watcher.known = current;
  } else {
    const fresh = await client.fetchAll(`${watcher.lastUid + 1}:*`, { uid: true }, { uid: true });
    added = fresh.map((m) => m.uid).filter((uid) => uid > watcher.lastUid);
    for (const uid of added) watcher.known.add(uid);
  }
  watcher.lastUid = Math.max(watcher.lastUid, ...added);

  const changed = new Set(watcher.changedUids);
  watcher.changedUids.clear();
  const seqs = [...watcher.changedSeqs];
  watcher.changedSeqs.clear();
  if (seqs.length > 0 && removed.length === 0) {
    const resolved = await client.fetchAll(seqs, { uid: true });
    for (const message of resolved) changed.add(message.uid);
  }
  for (const uid of added) changed.delete(uid);
  for (const uid of removed) changed.delete(uid);

  emitMailChanged(
    watcher.account,
    [...changed].map((uid) => messageId(watcher, uid)),
    removed.map((uid) => messageId(watcher, uid)),
  );
  if (added.length > 0) await emitReceived(watcher, client, added);
};

const schedule = (watcher: Watcher) => {
  if (watcher.timer || watcher.stopped) return;
  watcher.timer = setTimeout(() => {
    watcher.timer = null;
    enqueue(watcher, (client) => reconcile(watcher, client));
  }, FLUSH_DELAY_MS);
};

const connect = async (watcher: Watcher) => {
  const client = await createImapClient(await credentialsOf(watcher.account), {
    maxIdleTime: IDLE_RESTART_MS,
    autoIdleDelay: IDLE_START_MS,
  });
  watcher.client = client;
  client.on("error", (err: Error) => void fail(watcher, err));
  client.on("close", () => void fail(watcher, new Error("Connexion IMAP fermée")));
  client.on("exists", (event) => {
    if (event.path === INBOX && event.count > event.prevCount) schedule(watcher);
  });
  client.on("expunge", (event) => {
    if (event.path !== INBOX) return;
    watcher.expunged = true;
    schedule(watcher);
  });
  client.on("flags", (event) => {
    if (event.path !== INBOX) return;
    if (event.uid) watcher.changedUids.add(event.uid);
    else watcher.changedSeqs.add(event.seq);
    schedule(watcher);
  });

  await client.connect();
  if (watcher.stopped) {
    shutdown(watcher);
    return;
  }
  const mailbox = await client.mailboxOpen(INBOX, { readOnly: true });
  watcher.uidValidity = mailbox.uidValidity;
  watcher.known = await currentUids(client);
  watcher.lastUid = Math.max(0, ...watcher.known, mailbox.uidNext - 1);
  failures.delete(watcher.account.id);
  client.on("mailboxOpen", (opened) => {
    if (opened.path !== INBOX || opened.uidValidity === watcher.uidValidity) return;
    watcher.uidValidity = opened.uidValidity;
    watcher.expunged = true;
    watcher.lastUid = opened.uidNext - 1;
    schedule(watcher);
  });
};

export const startImapWatcher = (account: MailAccount) => {
  if (!WATCHED_PROVIDERS.includes(account.provider) || account.status !== "active") return;
  if (watchers.has(account.id) || watchers.size >= MAX_WATCHERS) return;
  const failure = failures.get(account.id);
  if (failure && failure.retryAt > Date.now()) return;
  const watcher: Watcher = {
    account,
    client: null,
    stopped: false,
    uidValidity: 0n,
    known: new Set(),
    lastUid: 0,
    expunged: false,
    changedSeqs: new Set(),
    changedUids: new Set(),
    timer: null,
    queue: Promise.resolve(),
  };
  watchers.set(account.id, watcher);
  watcher.queue = connect(watcher).catch((err) => fail(watcher, err));
};

export const stopImapWatcher = (accountId: string) => {
  failures.delete(accountId);
  const watcher = watchers.get(accountId);
  if (watcher) shutdown(watcher);
};

export const watchUserMailboxes = async (userId: string) => {
  const accounts = await db
    .select()
    .from(mailAccounts)
    .where(and(eq(mailAccounts.userId, userId), inArray(mailAccounts.provider, WATCHED_PROVIDERS), eq(mailAccounts.status, "active")));
  for (const account of accounts) startImapWatcher(account);
};

export const syncImapWatchers = async () => {
  for (const watcher of [...watchers.values()]) {
    if (!isOnline(watcher.account.userId)) shutdown(watcher);
  }
  const now = Date.now();
  for (const [accountId, failure] of failures) {
    if (failure.retryAt + MAX_COOLDOWN_MS < now) failures.delete(accountId);
  }
  const accounts = await db
    .select()
    .from(mailAccounts)
    .where(and(inArray(mailAccounts.provider, WATCHED_PROVIDERS), eq(mailAccounts.status, "active")));
  const active = new Set(accounts.map((a) => a.id));
  for (const watcher of [...watchers.values()]) {
    if (!active.has(watcher.account.id)) shutdown(watcher);
  }
  for (const account of accounts) {
    if (isOnline(account.userId)) startImapWatcher(account);
  }
  return watchers.size;
};

export const stopAllImapWatchers = () => {
  for (const watcher of [...watchers.values()]) shutdown(watcher);
};
