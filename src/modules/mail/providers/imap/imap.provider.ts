import { eq } from "drizzle-orm";
import type { FetchMessageObject, ImapFlow, ListResponse, SearchObject } from "imapflow";
import { type ParsedMail, simpleParser } from "mailparser";
import { db } from "@/config/db";
import { HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import { secretBoxEnabled } from "@/lib/secret-box";
import { type MailAccount, users } from "@/models";
import { GoogleApiError, sendGmailMessage } from "@/modules/integrations/google/google.client";
import { markAccountFailed } from "@/modules/mail/mail.account";
import {
  bufferStream,
  INLINE_IMAGE_MAX_BYTES,
  INLINE_IMAGE_TYPES,
  INLINE_IMAGES_MAX,
  INLINE_IMAGES_TOTAL_BYTES,
  safeDownloadType,
  referencedContentIds,
} from "@/modules/mail/mail.files";
import {
  type MailAttachmentView,
  type MailFolderRole,
  type MailFolderView,
  type MailMessageView,
  type MailSummary,
  sortMailFolders,
} from "@/modules/mail/mail.mapper";
import { normalizeContentId, sanitizeMailHtml, textToHtml } from "@/modules/mail/mail.sanitize";
import {
  buildMessage,
  type ComposedMail,
  composedSize,
  composeForward,
  composeNew,
  composeReply,
} from "@/modules/mail/providers/imap/imap.compose";
import {
  classifyMailError,
  closeImap,
  createSmtpTransport,
  credentialsOf,
  imapAuthMessage,
  MailServerError,
  type PoolEntry,
  withImap,
} from "@/modules/mail/providers/imap/imap.connection";
import {
  decodeAttachmentId,
  decodeFolderId,
  decodeMessageId,
  decodeOffset,
  encodeAttachmentId,
  encodeFolderId,
  encodeMessageId,
  encodeOffset,
  ImapNotFoundError,
  type MessageRef,
} from "@/modules/mail/providers/imap/imap.ids";
import {
  SUMMARY_QUERY,
  type ThreadKeys,
  threadKeysOf,
  toAddresses,
  toImapSummary,
} from "@/modules/mail/providers/imap/imap.mapper";
import { fetchSummary, summarize } from "@/modules/mail/providers/imap/imap.summaries";
import { stopImapWatcher } from "@/modules/mail/providers/imap/imap.realtime";
import { allowsRemoteImages, type MailProvider, type ReadOptions } from "@/modules/mail/providers/provider";

const MB = 1024 * 1024;
const MAX_SOURCE_BYTES = 40 * MB;
const MAX_OUTGOING_BYTES = 30 * MB;

const SPECIAL_USE_ROLES: Record<string, MailFolderRole> = {
  "\\Inbox": "inbox",
  "\\Drafts": "drafts",
  "\\Sent": "sent",
  "\\Trash": "deleted",
  "\\Junk": "junk",
  "\\Archive": "archive",
};

const WELL_KNOWN_SPECIAL_USE: Record<string, string> = {
  drafts: "\\Drafts",
  sentitems: "\\Sent",
  deleteditems: "\\Trash",
  junkemail: "\\Junk",
  archive: "\\Archive",
};

const AUTO_SAVES_SENT = /(?:^|\.)(?:gmail\.com|googlemail\.com|office365\.com|outlook\.com)$/i;

const selectable = (entry: ListResponse) => !entry.flags.has("\\Noselect") && !entry.flags.has("\\NonExistent");

const rememberSpecialUse = (entry: PoolEntry, list: ListResponse[]) => {
  entry.specialUse = new Map(
    list.flatMap((item) => (item.specialUse && selectable(item) ? [[item.specialUse, item.path] as const] : [])),
  );
  return entry.specialUse;
};

const specialUsePath = async (client: ImapFlow, entry: PoolEntry, use: string) => {
  const known = entry.specialUse ?? rememberSpecialUse(entry, await client.list());
  return known.get(use);
};

const resolveFolder = async (client: ImapFlow, entry: PoolEntry, ref: string) => {
  if (ref === "inbox") return "INBOX";
  const use = WELL_KNOWN_SPECIAL_USE[ref];
  if (use) {
    const path = await specialUsePath(client, entry, use);
    if (!path) throw new ImapNotFoundError();
    return path;
  }
  return decodeFolderId(ref);
};

const openMailbox = async (client: ImapFlow, path: string, readOnly: boolean) => {
  try {
    const lock = await client.getMailboxLock(path, { readOnly, acquireTimeout: 30_000 });
    const mailbox = client.mailbox;
    if (!mailbox) {
      lock.release();
      throw new ImapNotFoundError();
    }
    return { lock, mailbox };
  } catch (err) {
    if (classifyMailError(err) === null && !(err instanceof ImapNotFoundError)) {
      const response = typeof err === "object" && err !== null && "serverResponseCode" in err ? err.serverResponseCode : null;
      if (response === "NONEXISTENT" || response === "TRYCREATE") throw new ImapNotFoundError();
    }
    throw err;
  }
};

const withMessage = async <T>(
  client: ImapFlow,
  messageId: string,
  readOnly: boolean,
  run: (ref: MessageRef) => Promise<T>,
) => {
  const ref = decodeMessageId(messageId);
  const { lock, mailbox } = await openMailbox(client, ref.path, readOnly);
  try {
    if (String(mailbox.uidValidity) !== ref.uidValidity) throw new ImapNotFoundError();
    return await run(ref);
  } finally {
    lock.release();
  }
};

const loadSource = async (client: ImapFlow, uid: number) => {
  const meta = await client.fetchOne(String(uid), { uid: true, size: true }, { uid: true });
  if (!meta) throw new ImapNotFoundError();
  if ((meta.size ?? 0) > MAX_SOURCE_BYTES) throw new HttpError(413, "Ce mail est trop volumineux pour être ouvert dans Avenoir.");
  const message = await client.fetchOne(String(uid), { ...SUMMARY_QUERY, source: true }, { uid: true });
  if (!message || !message.source) throw new ImapNotFoundError();
  return { message, source: message.source };
};

const parseSource = (source: Buffer) => simpleParser(source, { skipImageLinks: true, skipTextLinks: true });

const isInlineImage = (attachment: ParsedMail["attachments"][number]) =>
  Boolean(attachment.cid) && INLINE_IMAGE_TYPES.has(attachment.contentType.toLowerCase());

const inlineImages = (parsed: ParsedMail, html: string) => {
  const referenced = referencedContentIds(html);
  let budget = INLINE_IMAGES_TOTAL_BYTES;
  const images = new Map<string, string>();
  const embedded = new Set<number>();
  parsed.attachments.forEach((attachment, index) => {
    if (images.size >= INLINE_IMAGES_MAX || !isInlineImage(attachment) || !attachment.cid) return;
    const cid = normalizeContentId(attachment.cid);
    if (!referenced.has(cid) || images.has(cid)) return;
    if (attachment.size > INLINE_IMAGE_MAX_BYTES || budget - attachment.size < 0) return;
    budget -= attachment.size;
    embedded.add(index);
    images.set(cid, `data:${attachment.contentType.toLowerCase()};base64,${attachment.content.toString("base64")}`);
  });
  return { images, embedded };
};

const attachmentViews = (parsed: ParsedMail, embedded: Set<number>): MailAttachmentView[] =>
  parsed.attachments.flatMap((attachment, index) =>
    embedded.has(index)
      ? []
      : [
          {
            id: encodeAttachmentId(index),
            name: attachment.filename?.trim() || "pièce jointe",
            contentType: attachment.contentType,
            size: attachment.size,
            isInline: attachment.contentDisposition === "inline",
            kind: attachment.contentType.toLowerCase() === "message/rfc822" ? "item" : "file",
          } satisfies MailAttachmentView,
        ],
  );

const userTimeZone = async (account: MailAccount) => {
  const user = await db.query.users.findFirst({ where: eq(users.id, account.userId), columns: { timezone: true } });
  return user?.timezone ?? "UTC";
};

const loadOriginal = (account: MailAccount, messageId: string) =>
  withImap(account, (client) =>
    withMessage(client, messageId, true, async (ref) => {
      const { source } = await loadSource(client, ref.uid);
      return { ref, parsed: await parseSource(source) };
    }),
  );

const addFlag = (account: MailAccount, ref: MessageRef, flag: string) =>
  withImap(account, async (client) => {
    const { lock, mailbox } = await openMailbox(client, ref.path, false);
    try {
      if (String(mailbox.uidValidity) === ref.uidValidity) {
        await client.messageFlagsAdd(String(ref.uid), [flag], { uid: true });
      }
    } finally {
      lock.release();
    }
  }).catch(() => undefined);

const deliver = async (account: MailAccount, mail: ComposedMail) => {
  if (composedSize(mail) > MAX_OUTGOING_BYTES) {
    throw new HttpError(413, "Le mail dépasse 30 Mo avec ses pièces jointes.");
  }
  if (account.provider === "gmail") {
    const { raw } = await buildMessage(mail, true);
    await sendGmailMessage(account, raw);
    return;
  }
  const { raw, envelope } = await buildMessage(mail, false);
  const transport = await createSmtpTransport(await credentialsOf(account));
  try {
    await transport.sendMail({ envelope, raw });
  } catch (err) {
    if (classifyMailError(err) !== "connection") throw err;
    logger.warn(
      { accountId: account.id, host: account.smtpHost, port: account.smtpPort },
      "Serveur SMTP injoignable : vérifiez que l'hébergeur de l'API autorise les ports 465 et 587",
    );
    throw new MailServerError("connection", "smtp", "Serveur SMTP injoignable");
  } finally {
    transport.close();
  }
  if (account.imapHost && AUTO_SAVES_SENT.test(account.imapHost)) return;
  const copy = await buildMessage(mail, true);
  await withImap(account, async (client, entry) => {
    const sent = await specialUsePath(client, entry, "\\Sent");
    if (sent) await client.append(sent, copy.raw, ["\\Seen"]);
  }).catch((err) =>
    logger.warn({ err: err instanceof Error ? err.message : err, accountId: account.id }, "Copie dans Envoyés impossible"),
  );
};

const buildMessageView = async (
  client: ImapFlow,
  path: string,
  uidValidity: bigint,
  uid: number,
  options: ReadOptions,
): Promise<MailMessageView> => {
  const { message, source } = await loadSource(client, uid);
  const parsed = await parseSource(source);
  const preview = (parsed.text ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const summary: MailSummary = toImapSummary(message, path, uidValidity, preview);
  const html = parsed.html || parsed.textAsHtml || textToHtml(parsed.text ?? "");
  const inline = inlineImages(parsed, html);
  const body = sanitizeMailHtml(html, {
    allowRemoteImages: allowsRemoteImages(options, message.envelope?.from?.[0]?.address),
    inlineImages: inline.images,
  });
  const attachments = attachmentViews(parsed, inline.embedded);
  return {
    ...summary,
    hasAttachments: attachments.length > 0,
    cc: toAddresses(message.envelope?.cc),
    bcc: toAddresses(message.envelope?.bcc),
    replyTo: toAddresses(message.envelope?.replyTo),
    body: { html: body.content, remoteImagesBlocked: body.remoteImagesBlocked },
    attachments,
  };
};

const MAX_THREAD_MESSAGES = 30;
const MAX_THREAD_MATCHES = 100;

type ThreadPlan = { path: string; criteria: SearchObject };

type ThreadHit = { path: string; uidValidity: bigint; uid: number; key: string; time: number; draft: boolean };

const timeOf = (message: FetchMessageObject) => {
  const value = message.internalDate ?? message.envelope?.date;
  const time = value ? new Date(value).getTime() : 0;
  return Number.isNaN(time) ? 0 : time;
};

const headerCriteria = (keys: ThreadKeys): SearchObject | null => {
  const ids = [...new Set([keys.messageId, ...keys.related].filter((id): id is string => Boolean(id)))];
  const options: SearchObject[] = [
    ...ids.map((id) => ({ header: { "message-id": id } })),
    ...(keys.root ? [{ header: { references: keys.root } }] : []),
    ...(keys.messageId ? [{ header: { "in-reply-to": keys.messageId } }] : []),
  ];
  if (options.length === 0) return null;
  return options.length === 1 ? (options[0] ?? null) : { or: options };
};

const threadPlans = async (client: ImapFlow, entry: PoolEntry, path: string, keys: ThreadKeys): Promise<ThreadPlan[]> => {
  if (keys.threadId && client.capabilities.has("X-GM-EXT-1")) {
    const all = await specialUsePath(client, entry, "\\All");
    if (all) return [{ path: all, criteria: { threadId: keys.threadId } }];
  }
  const criteria =
    keys.threadId && client.capabilities.has("OBJECTID") ? { threadId: keys.threadId } : headerCriteria(keys);
  if (!criteria) return [];
  const sent = await specialUsePath(client, entry, "\\Sent");
  const folders = [...new Set([path, "INBOX", sent].filter((f): f is string => Boolean(f)))];
  return folders.map((folder) => ({ path: folder, criteria }));
};

const searchThread = async (client: ImapFlow, plan: ThreadPlan): Promise<ThreadHit[]> => {
  const opened = await openMailbox(client, plan.path, true).catch((err) => {
    if (err instanceof ImapNotFoundError) return null;
    throw err;
  });
  if (!opened) return [];
  try {
    const uids = await client.search(plan.criteria, { uid: true });
    if (!uids || uids.length === 0) return [];
    const messages = await client.fetchAll(
      uids.slice(-MAX_THREAD_MATCHES),
      { uid: true, flags: true, envelope: true, internalDate: true },
      { uid: true },
    );
    return messages.map((message) => ({
      path: plan.path,
      uidValidity: opened.mailbox.uidValidity,
      uid: message.uid,
      key: messageIdOf(message) ?? `${plan.path}:${message.uid}`,
      time: timeOf(message),
      draft: message.flags?.has("\\Draft") ?? false,
    }));
  } finally {
    opened.lock.release();
  }
};

const messageIdOf = (message: FetchMessageObject) => message.envelope?.messageId?.trim().toLowerCase() || null;

const pickThread = (hits: ThreadHit[], origin: ThreadHit) => {
  const unique = new Map<string, ThreadHit>([[origin.key, origin]]);
  for (const hit of hits) {
    if (hit.draft || unique.has(hit.key)) continue;
    unique.set(hit.key, hit);
  }
  const sorted = [...unique.values()].sort((a, b) => a.time - b.time);
  const recent = sorted.slice(-MAX_THREAD_MESSAGES);
  return recent.includes(origin) ? recent : [...recent.slice(1), origin];
};

const groupByPath = (hits: ThreadHit[]) => {
  const groups = new Map<string, ThreadHit[]>();
  for (const hit of hits) groups.set(hit.path, [...(groups.get(hit.path) ?? []), hit]);
  return groups;
};

const folderView = (entry: ListResponse, children: number, parentId: string | null): MailFolderView => ({
  id: encodeFolderId(entry.path),
  name: entry.name,
  role: entry.specialUse ? (SPECIAL_USE_ROLES[entry.specialUse] ?? null) : entry.path.toUpperCase() === "INBOX" ? "inbox" : null,
  parentId,
  childCount: children,
  unreadCount: entry.status?.unseen ?? 0,
  totalCount: entry.status?.messages ?? 0,
});

export const imapProvider: MailProvider = {
  name: "imap",
  available: () => secretBoxEnabled,
  realtime: () => "idle",

  listFolders: (account, { parentId }) =>
    withImap(account, async (client, entry) => {
      const list = await client.list({ statusQuery: { messages: true, unseen: true } });
      rememberSpecialUse(entry, list);
      const byPath = new Map(list.map((item) => [item.path, item]));
      const children = (path: string) => list.filter((item) => item.parentPath === path && selectable(item)).length;
      const isContainer = (path: string) => {
        const parent = byPath.get(path);
        return Boolean(parent && !selectable(parent) && !parent.parentPath);
      };

      const parentPath = parentId ? decodeFolderId(parentId) : null;
      const visible = list.filter((item) => {
        if (!selectable(item)) return false;
        if (parentPath !== null) return item.parentPath === parentPath;
        return !item.parentPath || isContainer(item.parentPath);
      });
      return sortMailFolders(
        visible.map((item) =>
          folderView(
            item,
            children(item.path),
            item.parentPath && !isContainer(item.parentPath) ? encodeFolderId(item.parentPath) : null,
          ),
        ),
      );
    }),

  listMessages: (account, { folder, search, unread, limit, cursor }) =>
    withImap(account, async (client, entry) => {
      const path = await resolveFolder(client, entry, folder);
      const offset = decodeOffset(cursor);
      const { lock, mailbox } = await openMailbox(client, path, true);
      try {
        let messages: FetchMessageObject[];
        let total: number;
        if (search || unread) {
          const found = await client.search(unread ? { seen: false } : { text: search }, { uid: true });
          const uids = (found || []).sort((a, b) => b - a);
          total = uids.length;
          const page = uids.slice(offset, offset + limit);
          messages = page.length > 0 ? await client.fetchAll(page, SUMMARY_QUERY, { uid: true }) : [];
          messages.sort((a, b) => b.uid - a.uid);
        } else {
          total = mailbox.exists;
          const end = total - offset;
          const start = Math.max(1, end - limit + 1);
          messages = end >= 1 ? await client.fetchAll(`${start}:${end}`, SUMMARY_QUERY) : [];
          messages.sort((a, b) => b.seq - a.seq);
        }
        return {
          messages: await summarize(client, messages, path, mailbox.uidValidity),
          nextCursor: offset + limit < total ? encodeOffset(offset + limit) : null,
        };
      } finally {
        lock.release();
      }
    }),

  getMessage: (account, messageId, options) =>
    withImap(account, (client) =>
      withMessage(client, messageId, true, (ref) =>
        buildMessageView(client, ref.path, BigInt(ref.uidValidity), ref.uid, options),
      ),
    ),

  getThread: (account, messageId, options) =>
    withImap(account, async (client, entry) => {
      const ref = decodeMessageId(messageId);
      const origin = await withMessage(client, messageId, true, async () => {
        const message = await client.fetchOne(String(ref.uid), SUMMARY_QUERY, { uid: true });
        if (!message) throw new ImapNotFoundError();
        return message;
      });
      const keys = threadKeysOf(origin);
      const plans = await threadPlans(client, entry, ref.path, keys);
      const hits: ThreadHit[] = [];
      for (const plan of plans) hits.push(...(await searchThread(client, plan)));
      const selected = pickThread(hits, {
        path: ref.path,
        uidValidity: BigInt(ref.uidValidity),
        uid: ref.uid,
        key: keys.messageId ?? `${ref.path}:${ref.uid}`,
        time: timeOf(origin),
        draft: false,
      });
      const views: MailMessageView[] = [];
      for (const [path, group] of groupByPath(selected)) {
        const { lock, mailbox } = await openMailbox(client, path, true);
        try {
          for (const hit of group) {
            if (mailbox.uidValidity !== hit.uidValidity) continue;
            const view = await buildMessageView(client, path, hit.uidValidity, hit.uid, options).catch((err) => {
              if (err instanceof ImapNotFoundError || err instanceof HttpError) return null;
              throw err;
            });
            if (view) views.push(view);
          }
        } finally {
          lock.release();
        }
      }
      return views.sort((a, b) => Date.parse(a.receivedAt ?? a.sentAt ?? "") - Date.parse(b.receivedAt ?? b.sentAt ?? ""));
    }),

  updateMessage: (account, messageId, input) =>
    withImap(account, (client, entry) =>
      withMessage(client, messageId, false, async (ref) => {
        const range = String(ref.uid);
        const options = { uid: true };
        if (input.isRead !== undefined) {
          await (input.isRead ? client.messageFlagsAdd(range, ["\\Seen"], options) : client.messageFlagsRemove(range, ["\\Seen"], options));
        }
        if (input.flagged !== undefined) {
          await (input.flagged
            ? client.messageFlagsAdd(range, ["\\Flagged"], options)
            : client.messageFlagsRemove(range, ["\\Flagged"], options));
        }
        const validity = BigInt(ref.uidValidity);
        const summary = await fetchSummary(client, ref.path, validity, ref.uid);
        if (!input.folderId) return summary;

        const destination = await resolveFolder(client, entry, input.folderId);
        if (destination === ref.path) return summary;
        const moved = await client.messageMove(range, destination, options);
        const newUid = moved ? moved.uidMap?.get(ref.uid) : undefined;
        if (!moved || !newUid || moved.uidValidity === undefined) {
          return { ...summary, folderId: encodeFolderId(destination) };
        }
        return {
          ...summary,
          id: encodeMessageId({ path: destination, uidValidity: String(moved.uidValidity), uid: newUid }),
          folderId: encodeFolderId(destination),
        };
      }),
    ),

  deleteMessage: (account, messageId, { permanent }) =>
    withImap(account, (client, entry) =>
      withMessage(client, messageId, false, async (ref) => {
        const trash = await specialUsePath(client, entry, "\\Trash");
        if (permanent || !trash || trash === ref.path) {
          await client.messageDelete(String(ref.uid), { uid: true });
          return;
        }
        await client.messageMove(String(ref.uid), trash, { uid: true });
      }),
    ),

  downloadAttachment: async (account, messageId, attachmentId) => {
    const index = decodeAttachmentId(attachmentId);
    const { parsed } = await loadOriginal(account, messageId);
    const attachment = parsed.attachments[index];
    if (!attachment) throw new ImapNotFoundError();
    const item = attachment.contentType.toLowerCase() === "message/rfc822";
    const baseName = attachment.filename?.trim() || (item ? "message" : "piece-jointe");
    return {
      name: item && !/\.eml$/i.test(baseName) ? `${baseName}.eml` : baseName,
      contentType: safeDownloadType(attachment.contentType),
      body: bufferStream(attachment.content),
    };
  },

  sendMessage: async (account, input, files) => {
    await deliver(account, composeNew(account, input, files));
  },

  replyMessage: async (account, messageId, input, files) => {
    const [{ ref, parsed }, timeZone] = await Promise.all([loadOriginal(account, messageId), userTimeZone(account)]);
    await deliver(account, composeReply(account, parsed, input, files, timeZone));
    await addFlag(account, ref, "\\Answered");
  },

  forwardMessage: async (account, messageId, input, files) => {
    const [{ ref, parsed }, timeZone] = await Promise.all([loadOriginal(account, messageId), userTimeZone(account)]);
    await deliver(account, composeForward(account, parsed, input, files, timeZone));
    await addFlag(account, ref, "$Forwarded");
  },

  disconnect: async (account) => {
    stopImapWatcher(account.id);
    closeImap(account.id);
  },

  toHttpError: async (account, err, notFound) => {
    if (err instanceof HttpError) return err;
    if (err instanceof GoogleApiError) {
      if (err.status === 400) {
        return new HttpError(422, "Gmail a refusé le mail. Vérifiez les destinataires et les pièces jointes.");
      }
      if (err.status === 413) return new HttpError(413, "Le mail est trop lourd pour Gmail.");
      if (err.status === 429 || err.reason === "rateLimitExceeded" || err.reason === "userRateLimitExceeded") {
        return new HttpError(429, "Gmail limite les envois, réessayez dans un instant.");
      }
      if (err.status === 403) {
        const message = "Google refuse l'envoi pour ce compte. Reconnectez-le avec Google.";
        await markAccountFailed(account, "revoked", message);
        return new HttpError(409, message);
      }
      logger.warn({ status: err.status, reason: err.reason, accountId: account.id }, "Erreur API Gmail");
      return new HttpError(502, "Gmail est indisponible, réessayez dans un instant.");
    }
    switch (classifyMailError(err)) {
      case "not_found":
        return new HttpError(404, notFound);
      case "auth": {
        closeImap(account.id);
        const message = imapAuthMessage(account, err);
        await markAccountFailed(account, "revoked", message);
        return new HttpError(409, message);
      }
      case "certificate":
        return new HttpError(502, "Le certificat du serveur mail n'est pas valide.");
      case "insecure":
        return new HttpError(502, "Le serveur mail ne propose plus de connexion chiffrée.");
      case "connection":
        return new HttpError(
          502,
          err instanceof MailServerError && err.server === "smtp"
            ? "Le serveur d'envoi des mails (SMTP) est injoignable, le mail n'est pas parti. Réessayez dans un instant."
            : "Le serveur mail est injoignable, réessayez dans un instant.",
        );
      case "unsafe_host":
        return new HttpError(422, "Ce serveur mail n'est pas autorisé.");
      case "rejected":
        return new HttpError(422, "Le serveur mail a refusé la demande. Vérifiez les destinataires et les pièces jointes.");
      default:
        logger.warn({ err: err instanceof Error ? err.message : err, accountId: account.id }, "Erreur IMAP/SMTP");
        return new HttpError(502, "Le serveur mail a renvoyé une erreur, réessayez dans un instant.");
    }
  },
};
