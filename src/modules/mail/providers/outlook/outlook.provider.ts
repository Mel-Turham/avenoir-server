import { HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import type { MailUpload } from "@/middlewares/upload-mail-files";
import type { MailAccount } from "@/models";
import { REVOKED_MESSAGE } from "@/modules/mail/mail.account";
import type { MailFolderRole, MailFolderView } from "@/modules/mail/mail.mapper";
import {
  normalizeContentId,
  sanitizeMailHtml,
  sanitizeOutgoingHtml,
  textToHtml,
} from "@/modules/mail/mail.sanitize";
import {
  type Cursor,
  cursorSchema,
  type RecipientInput,
  WELL_KNOWN_FOLDERS,
} from "@/modules/mail/mail.schema";
import {
  FORBIDDEN_MESSAGE,
  recordOutlookFailure,
  rememberInboxId,
} from "@/modules/mail/providers/outlook/outlook.account";
import {
  graphApi,
  graphFetch,
  OutlookApiError,
  OutlookAuthRevokedError,
  outlookMailEnabled,
  outlookWebhookEnabled,
  uploadChunk,
} from "@/modules/mail/providers/outlook/outlook.client";
import { deleteMailSubscription } from "@/modules/mail/providers/outlook/outlook.realtime";
import {
  DETAIL_FIELDS,
  type GraphAttachment,
  type GraphFolder,
  type GraphMessage,
  type GraphPage,
  type GraphRecipient,
  SUMMARY_FIELDS,
  toAddresses,
  toAttachmentView,
  toFolderView,
  toMailSummary,
} from "@/modules/mail/providers/outlook/outlook.types";
import type { MailProvider } from "@/modules/mail/providers/provider";

const MB = 1024 * 1024;
const DIRECT_ATTACHMENT_LIMIT = 3_000_000;
const UPLOAD_CHUNK_BYTES = 320 * 1024 * 12;
const INLINE_IMAGE_MAX_BYTES = MB;
const INLINE_IMAGES_TOTAL_BYTES = 4 * MB;
const INLINE_IMAGES_MAX = 20;
const INLINE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp"]);
const MAX_FOLDER_PAGES = 3;
const PREFER_HTML = 'outlook.body-content-type="html"';

const folderPath = (ref: string) => `/me/mailFolders/${encodeURIComponent(ref)}`;
const messagePath = (id: string) => `/me/messages/${encodeURIComponent(id)}`;

const encodeCursor = (cursor: Cursor) => Buffer.from(JSON.stringify(cursor)).toString("base64url");

const decodeCursor = (raw: string | undefined) => {
  if (!raw) return undefined;
  const invalid = new HttpError(422, "Curseur invalide.", [
    { source: "query", field: "cursor", message: "Curseur invalide." },
  ]);
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    throw invalid;
  }
  const parsed = cursorSchema.safeParse(value);
  if (!parsed.success || (parsed.data.k === "skip" && !/^\d{1,6}$/.test(parsed.data.v))) throw invalid;
  return parsed.data;
};

const nextCursor = (nextLink: string | undefined) => {
  if (!nextLink) return null;
  const params = new URL(nextLink).searchParams;
  const skiptoken = params.get("$skiptoken");
  if (skiptoken) return encodeCursor({ k: "skiptoken", v: skiptoken });
  const skip = params.get("$skip");
  if (skip) return encodeCursor({ k: "skip", v: skip });
  return null;
};

const ROLE_BY_WELL_KNOWN: Record<string, MailFolderRole> = {
  inbox: "inbox",
  drafts: "drafts",
  sentitems: "sent",
  deleteditems: "deleted",
  junkemail: "junk",
  archive: "archive",
};

const ROLE_ORDER: MailFolderRole[] = ["inbox", "drafts", "sent", "archive", "junk", "deleted"];

type BatchResponse = { responses?: { id: string; status: number; body?: { id?: string } }[] };

const wellKnownFolderIds = async (account: MailAccount) => {
  const result = await graphApi<BatchResponse>(account, "/$batch", {
    method: "POST",
    body: {
      requests: WELL_KNOWN_FOLDERS.map((name) => ({
        id: name,
        method: "GET",
        url: `/me/mailFolders/${name}?$select=id`,
      })),
    },
  });
  const roles = new Map<string, MailFolderRole>();
  for (const response of result.responses ?? []) {
    const role = ROLE_BY_WELL_KNOWN[response.id];
    if (response.status === 200 && response.body?.id && role) roles.set(response.body.id, role);
  }
  return roles;
};

const sortFolders = (folders: MailFolderView[]) =>
  folders.sort((a, b) => {
    const ra = a.role ? ROLE_ORDER.indexOf(a.role) : ROLE_ORDER.length;
    const rb = b.role ? ROLE_ORDER.indexOf(b.role) : ROLE_ORDER.length;
    return ra - rb || a.name.localeCompare(b.name, "fr");
  });

const loadFolders = async (account: MailAccount, path: string) => {
  const folders: GraphFolder[] = [];
  let next: string | undefined = path;
  let query: Record<string, string> | undefined = {
    $top: "100",
    $select: "id,displayName,parentFolderId,childFolderCount,unreadItemCount,totalItemCount",
  };
  for (let page = 0; next && page < MAX_FOLDER_PAGES; page += 1) {
    const result: GraphPage<GraphFolder> = await graphApi<GraphPage<GraphFolder>>(account, next, { query });
    folders.push(...(result.value ?? []));
    next = result["@odata.nextLink"];
    query = undefined;
  }
  return folders;
};

const listAttachments = async (account: MailAccount, messageId: string) => {
  const page = await graphApi<GraphPage<GraphAttachment>>(account, `${messagePath(messageId)}/attachments`, {
    query: { $select: "id,name,contentType,size,isInline" },
  });
  return page.value ?? [];
};

const isInlineImage = (attachment: GraphAttachment) =>
  attachment.isInline === true && INLINE_IMAGE_TYPES.has((attachment.contentType ?? "").toLowerCase());

const loadInlineImages = async (account: MailAccount, messageId: string, attachments: GraphAttachment[]) => {
  let budget = INLINE_IMAGES_TOTAL_BYTES;
  const candidates = attachments
    .filter((a) => isInlineImage(a) && (a.size ?? 0) <= INLINE_IMAGE_MAX_BYTES)
    .filter((a) => {
      budget -= a.size ?? 0;
      return budget >= 0;
    })
    .slice(0, INLINE_IMAGES_MAX);

  const loaded = await Promise.all(
    candidates.map((a) =>
      graphApi<GraphAttachment>(account, `${messagePath(messageId)}/attachments/${encodeURIComponent(a.id)}`).catch(
        () => null,
      ),
    ),
  );
  const images = new Map<string, string>();
  for (const attachment of loaded) {
    if (!attachment?.contentId || !attachment.contentBytes) continue;
    const type = (attachment.contentType ?? "").toLowerCase();
    if (!INLINE_IMAGE_TYPES.has(type)) continue;
    images.set(normalizeContentId(attachment.contentId), `data:${type};base64,${attachment.contentBytes}`);
  }
  return images;
};

const UNSAFE_INLINE_TYPES =
  /^(?:text\/html|text\/xml|application\/xml|application\/xhtml\+xml|image\/svg\+xml|application\/javascript|text\/javascript)$/i;
const MIME_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

const toGraphRecipients = (list: RecipientInput[]): GraphRecipient[] =>
  list.map((r) => ({ emailAddress: { address: r.email, ...(r.name ? { name: r.name } : {}) } }));

const mergeRecipients = (existing: GraphRecipient[] | null | undefined, added: RecipientInput[]) => {
  const seen = new Set<string>();
  return [...(existing ?? []), ...toGraphRecipients(added)].filter((r) => {
    const key = r.emailAddress?.address?.toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const userHtml = (body: string, bodyType: "html" | "text") =>
  bodyType === "html" ? sanitizeOutgoingHtml(body) : textToHtml(body);

const prependToDraft = (draft: GraphMessage, html: string) => {
  const quoted = draft.body?.content ?? "";
  const quotedHtml = draft.body?.contentType?.toLowerCase() === "text" ? textToHtml(quoted) : quoted;
  if (!html) return quotedHtml;
  const body = /<body[^>]*>/i;
  return body.test(quotedHtml)
    ? quotedHtml.replace(body, (tag) => `${tag}<div>${html}</div><br>`)
    : `<div>${html}</div><br>${quotedHtml}`;
};

const attachFiles = async (account: MailAccount, draftId: string, files: MailUpload[]) => {
  const path = `${messagePath(draftId)}/attachments`;
  for (const file of files) {
    if (file.size < DIRECT_ATTACHMENT_LIMIT) {
      await graphApi(account, path, {
        method: "POST",
        body: {
          "@odata.type": "#microsoft.graph.fileAttachment",
          name: file.name,
          contentType: file.contentType,
          contentBytes: file.buffer.toString("base64"),
        },
      });
      continue;
    }
    const session = await graphApi<{ uploadUrl?: string }>(account, `${path}/createUploadSession`, {
      method: "POST",
      body: {
        AttachmentItem: {
          attachmentType: "file",
          name: file.name,
          size: file.size,
          contentType: file.contentType,
        },
      },
    });
    if (!session.uploadUrl) throw new HttpError(502, "Outlook n'a pas ouvert de session d'envoi.");
    for (let start = 0; start < file.size; start += UPLOAD_CHUNK_BYTES) {
      const chunk = file.buffer.subarray(start, Math.min(start + UPLOAD_CHUNK_BYTES, file.size));
      await uploadChunk(session.uploadUrl, chunk, start, file.size);
    }
  }
};

const deleteDraft = (account: MailAccount, draftId: string) =>
  graphApi(account, messagePath(draftId), { method: "DELETE" }).catch((err) =>
    logger.warn({ err: err instanceof Error ? err.message : err }, "Brouillon Outlook non supprimé"),
  );

const sendDraft = async (account: MailAccount, draftId: string, files: MailUpload[]) => {
  try {
    await attachFiles(account, draftId, files);
    await graphApi(account, `${messagePath(draftId)}/send`, { method: "POST" });
  } catch (err) {
    await deleteDraft(account, draftId);
    throw err;
  }
};

const completeDraft = async (account: MailAccount, draftId: string, patch: Record<string, unknown>, files: MailUpload[]) => {
  try {
    await graphApi(account, messagePath(draftId), { method: "PATCH", body: patch });
  } catch (err) {
    await deleteDraft(account, draftId);
    throw err;
  }
  await sendDraft(account, draftId, files);
};

const NOT_FOUND_CODES = new Set(["ErrorItemNotFound", "ErrorInvalidIdMalformed", "ResourceNotFound"]);

export const outlookProvider: MailProvider = {
  name: "outlook",
  available: () => outlookMailEnabled,
  realtime: () => (outlookWebhookEnabled ? "webhook" : "polling"),

  listFolders: async (account, { parentId }) => {
    const path = parentId ? `${folderPath(parentId)}/childFolders` : "/me/mailFolders";
    const [folders, roles] = await Promise.all([loadFolders(account, path), wellKnownFolderIds(account)]);
    await rememberInboxId(account, [...roles].find(([, role]) => role === "inbox")?.[0]);
    return sortFolders(folders.map((f) => toFolderView(f, roles.get(f.id) ?? null)));
  },

  listMessages: async (account, input) => {
    const cursor = decodeCursor(input.cursor);
    const query: Record<string, string> = { $select: SUMMARY_FIELDS, $top: String(input.limit) };
    if (input.search) {
      query.$search = `"${input.search.replace(/["\\]/g, " ").trim()}"`;
    } else {
      query.$orderby = "receivedDateTime desc";
      if (input.unread) query.$filter = "receivedDateTime ge 1900-01-01T00:00:00Z and isRead eq false";
    }
    if (cursor) query[cursor.k === "skip" ? "$skip" : "$skiptoken"] = cursor.v;
    const page = await graphApi<GraphPage<GraphMessage>>(account, `${folderPath(input.folder)}/messages`, { query });
    return {
      messages: (page.value ?? []).map(toMailSummary),
      nextCursor: nextCursor(page["@odata.nextLink"]),
    };
  },

  getMessage: async (account, messageId, { images }) => {
    const message = await graphApi<GraphMessage>(account, messagePath(messageId), {
      query: { $select: DETAIL_FIELDS },
      prefer: [PREFER_HTML],
    });
    const html = message.body?.content ?? "";
    const hasCid = /cid:/i.test(html);
    const attachments = message.hasAttachments || hasCid ? await listAttachments(account, messageId) : [];
    const inlineImages = hasCid ? await loadInlineImages(account, messageId, attachments) : undefined;
    const body = sanitizeMailHtml(html, { allowRemoteImages: images, inlineImages });
    return {
      ...toMailSummary(message),
      cc: toAddresses(message.ccRecipients),
      bcc: toAddresses(message.bccRecipients),
      replyTo: toAddresses(message.replyTo),
      body: { html: body.content, remoteImagesBlocked: body.remoteImagesBlocked },
      attachments: attachments.filter((a) => !isInlineImage(a)).map(toAttachmentView),
    };
  },

  updateMessage: async (account, messageId, input) => {
    let message: GraphMessage | undefined;
    if (input.isRead !== undefined || input.flagged !== undefined) {
      message = await graphApi<GraphMessage>(account, messagePath(messageId), {
        method: "PATCH",
        body: {
          ...(input.isRead !== undefined ? { isRead: input.isRead } : {}),
          ...(input.flagged !== undefined ? { flag: { flagStatus: input.flagged ? "flagged" : "notFlagged" } } : {}),
        },
      });
    }
    if (input.folderId) {
      message = await graphApi<GraphMessage>(account, `${messagePath(messageId)}/move`, {
        method: "POST",
        body: { destinationId: input.folderId },
      });
    }
    if (!message) throw new HttpError(422, "Aucune modification demandée.");
    return toMailSummary(message);
  },

  deleteMessage: async (account, messageId, { permanent }) => {
    if (permanent) {
      await graphApi(account, messagePath(messageId), { method: "DELETE" });
      return;
    }
    await graphApi(account, `${messagePath(messageId)}/move`, {
      method: "POST",
      body: { destinationId: "deleteditems" },
    });
  },

  downloadAttachment: async (account, messageId, attachmentId) => {
    const path = `${messagePath(messageId)}/attachments/${encodeURIComponent(attachmentId)}`;
    const meta = await graphApi<GraphAttachment>(account, path, { query: { $select: "id,name,contentType,size" } });
    const view = toAttachmentView(meta);
    if (view.kind === "reference") {
      throw new HttpError(422, "Cette pièce jointe est un lien vers un fichier en ligne, ouvrez-la depuis Outlook.");
    }
    const res = await graphFetch(account, `${path}/$value`);
    if (!res.body) throw new HttpError(404, "Pièce jointe introuvable.");
    const declared = view.kind === "item" ? "message/rfc822" : (view.contentType.split(";")[0]?.trim() ?? "");
    const contentType =
      MIME_TYPE.test(declared) && !UNSAFE_INLINE_TYPES.test(declared) ? declared : "application/octet-stream";
    const name = view.kind === "item" && !/\.eml$/i.test(view.name) ? `${view.name}.eml` : view.name;
    return { name, contentType, body: res.body };
  },

  sendMessage: async (account, input, files) => {
    const message = {
      subject: input.subject,
      importance: input.importance,
      body: {
        contentType: input.bodyType === "html" ? "HTML" : "Text",
        content: input.bodyType === "html" ? sanitizeOutgoingHtml(input.body) : input.body,
      },
      toRecipients: toGraphRecipients(input.to),
      ccRecipients: toGraphRecipients(input.cc),
      bccRecipients: toGraphRecipients(input.bcc),
    };
    if (files.length === 0) {
      await graphApi(account, "/me/sendMail", { method: "POST", body: { message, saveToSentItems: true } });
      return;
    }
    const draft = await graphApi<GraphMessage>(account, "/me/messages", { method: "POST", body: message });
    await sendDraft(account, draft.id, files);
  },

  replyMessage: async (account, messageId, input, files) => {
    const action = input.replyAll ? "createReplyAll" : "createReply";
    const draft = await graphApi<GraphMessage>(account, `${messagePath(messageId)}/${action}`, {
      method: "POST",
      body: {},
      prefer: [PREFER_HTML],
    });
    await completeDraft(
      account,
      draft.id,
      {
        body: { contentType: "HTML", content: prependToDraft(draft, userHtml(input.body, input.bodyType)) },
        ...(input.cc.length > 0 ? { ccRecipients: mergeRecipients(draft.ccRecipients, input.cc) } : {}),
        ...(input.bcc.length > 0 ? { bccRecipients: mergeRecipients(draft.bccRecipients, input.bcc) } : {}),
      },
      files,
    );
  },

  forwardMessage: async (account, messageId, input, files) => {
    const draft = await graphApi<GraphMessage>(account, `${messagePath(messageId)}/createForward`, {
      method: "POST",
      body: {},
      prefer: [PREFER_HTML],
    });
    await completeDraft(
      account,
      draft.id,
      {
        body: { contentType: "HTML", content: prependToDraft(draft, userHtml(input.body, input.bodyType)) },
        toRecipients: toGraphRecipients(input.to),
        ccRecipients: toGraphRecipients(input.cc),
        bccRecipients: toGraphRecipients(input.bcc),
      },
      files,
    );
  },

  disconnect: async (account) => {
    if (account.status === "active") await deleteMailSubscription(account);
  },

  toHttpError: async (account, err, notFound) => {
    if (err instanceof HttpError) return err;
    if (err instanceof OutlookAuthRevokedError) {
      await recordOutlookFailure(account, err);
      return new HttpError(409, REVOKED_MESSAGE);
    }
    if (!(err instanceof OutlookApiError)) return err;
    if (err.status === 404 || (err.code && NOT_FOUND_CODES.has(err.code))) return new HttpError(404, notFound);
    if (err.status === 403) {
      await recordOutlookFailure(account, err);
      return new HttpError(403, FORBIDDEN_MESSAGE);
    }
    if (err.status === 429) return new HttpError(429, "Outlook limite les requêtes, réessayez dans un instant.");
    if (err.status === 400 || err.status === 413 || err.status === 422) {
      return new HttpError(422, "Outlook a refusé la requête. Vérifiez les destinataires et les pièces jointes.");
    }
    logger.warn({ status: err.status, code: err.code }, "Erreur Microsoft Graph");
    return new HttpError(502, "Outlook est indisponible, réessayez dans un instant.");
  },
};
