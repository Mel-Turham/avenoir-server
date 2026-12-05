import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { Request, Response } from "express";
import { sendSuccessResponse } from "@/lib/api-response";
import { HttpError } from "@/lib/http-error";
import { mailFilesOf, mailInputOf } from "@/middlewares/upload-mail-files";
import { validatedQuery } from "@/middlewares/validate";
import type {
  AccountParams,
  AttachmentParams,
  CreateAccountInput,
  DeleteMessageQuery,
  DiscoverInput,
  FoldersQuery,
  ForwardMessageInput,
  ListMessagesQuery,
  MessageParams,
  MessageQuery,
  ReplyMessageInput,
  SendMessageInput,
  TrustedSenderParams,
  TrustSenderInput,
  UnifiedInboxQuery,
  UpdateAccountInput,
  UpdateMessageInput,
} from "@/modules/mail/mail.schema";
import { discoverMailSettings } from "@/modules/mail/mail.discovery";
import { listTrustedSendersService, trustSenderService, untrustSenderService } from "@/modules/mail/mail.trusted";
import { unifiedInboxService } from "@/modules/mail/mail.unified";
import {
  createAccountService,
  deleteAccountService,
  deleteMessageService,
  downloadAttachmentService,
  forwardMessageService,
  getMessageService,
  getThreadService,
  listAccountsService,
  listFoldersService,
  listMessagesService,
  replyMessageService,
  sendMessageService,
  updateAccountService,
  updateMessageService,
} from "@/modules/mail/mail.service";

const currentUserId = (req: Pick<Request, "userId">) => {
  if (!req.userId) throw new HttpError(401, "Authentification requise");
  return req.userId;
};

const contentDisposition = (name: string) => {
  const fallback = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
};

export const discoverController = async (req: Request<Record<string, never>, unknown, DiscoverInput>, res: Response) => {
  return sendSuccessResponse(res, { discovery: await discoverMailSettings(req.body.email) });
};

export const unifiedInboxController = async (req: Request, res: Response) => {
  return sendSuccessResponse(res, await unifiedInboxService(currentUserId(req), validatedQuery<UnifiedInboxQuery>(req)));
};

export const listAccountsController = async (req: Request, res: Response) => {
  return sendSuccessResponse(res, await listAccountsService(currentUserId(req)));
};

export const createAccountController = async (
  req: Request<Record<string, never>, unknown, CreateAccountInput>,
  res: Response,
) => {
  return sendSuccessResponse(res, await createAccountService(currentUserId(req), req.body), 201);
};

export const updateAccountController = async (req: Request<AccountParams, unknown, UpdateAccountInput>, res: Response) => {
  return sendSuccessResponse(res, await updateAccountService(currentUserId(req), req.params.accountId, req.body));
};

export const deleteAccountController = async (req: Request<AccountParams>, res: Response) => {
  await deleteAccountService(currentUserId(req), req.params.accountId);
  return res.status(204).end();
};

export const listFoldersController = async (req: Request<AccountParams>, res: Response) => {
  return sendSuccessResponse(
    res,
    await listFoldersService(currentUserId(req), req.params.accountId, validatedQuery<FoldersQuery>(req)),
  );
};

export const listMessagesController = async (req: Request<AccountParams>, res: Response) => {
  return sendSuccessResponse(
    res,
    await listMessagesService(currentUserId(req), req.params.accountId, validatedQuery<ListMessagesQuery>(req)),
  );
};

export const getMessageController = async (req: Request<MessageParams>, res: Response) => {
  const { accountId, messageId } = req.params;
  return sendSuccessResponse(
    res,
    await getMessageService(currentUserId(req), accountId, messageId, validatedQuery<MessageQuery>(req)),
  );
};

export const getThreadController = async (req: Request<MessageParams>, res: Response) => {
  const { accountId, messageId } = req.params;
  return sendSuccessResponse(
    res,
    await getThreadService(currentUserId(req), accountId, messageId, validatedQuery<MessageQuery>(req)),
  );
};

export const updateMessageController = async (
  req: Request<MessageParams, unknown, UpdateMessageInput>,
  res: Response,
) => {
  const { accountId, messageId } = req.params;
  return sendSuccessResponse(res, await updateMessageService(currentUserId(req), accountId, messageId, req.body));
};

export const deleteMessageController = async (req: Request<MessageParams>, res: Response) => {
  const { accountId, messageId } = req.params;
  await deleteMessageService(currentUserId(req), accountId, messageId, validatedQuery<DeleteMessageQuery>(req));
  return res.status(204).end();
};

export const downloadAttachmentController = async (req: Request<AttachmentParams>, res: Response) => {
  const { accountId, messageId, attachmentId } = req.params;
  const file = await downloadAttachmentService(currentUserId(req), accountId, messageId, attachmentId);
  res.setHeader("content-type", file.contentType);
  res.setHeader("content-disposition", contentDisposition(file.name));
  res.setHeader("cache-control", "private, no-store");
  try {
    await pipeline(Readable.fromWeb(file.body as NodeReadableStream<Uint8Array>), res);
  } catch (err) {
    req.log.warn({ err: err instanceof Error ? err.message : err }, "Téléchargement de pièce jointe interrompu");
    res.destroy();
  }
};

export const sendMessageController = async (req: Request<AccountParams>, res: Response) => {
  return sendSuccessResponse(
    res,
    await sendMessageService(
      currentUserId(req),
      req.params.accountId,
      mailInputOf<SendMessageInput>(res),
      mailFilesOf(res),
    ),
    202,
  );
};

export const replyMessageController = async (req: Request<MessageParams>, res: Response) => {
  const { accountId, messageId } = req.params;
  return sendSuccessResponse(
    res,
    await replyMessageService(
      currentUserId(req),
      accountId,
      messageId,
      mailInputOf<ReplyMessageInput>(res),
      mailFilesOf(res),
    ),
    202,
  );
};

export const forwardMessageController = async (req: Request<MessageParams>, res: Response) => {
  const { accountId, messageId } = req.params;
  return sendSuccessResponse(
    res,
    await forwardMessageService(
      currentUserId(req),
      accountId,
      messageId,
      mailInputOf<ForwardMessageInput>(res),
      mailFilesOf(res),
    ),
    202,
  );
};

export const listTrustedSendersController = async (req: Request, res: Response) => {
  return sendSuccessResponse(res, await listTrustedSendersService(currentUserId(req)));
};

export const trustSenderController = async (req: Request<unknown, unknown, TrustSenderInput>, res: Response) => {
  return sendSuccessResponse(res, await trustSenderService(currentUserId(req), req.body.email));
};

export const untrustSenderController = async (req: Request<TrustedSenderParams>, res: Response) => {
  await untrustSenderService(currentUserId(req), req.params.email);
  return res.status(204).end();
};
