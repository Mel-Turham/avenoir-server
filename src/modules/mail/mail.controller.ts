import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { Request, Response } from "express";
import { sendSuccessResponse } from "@/lib/api-response";
import { HttpError } from "@/lib/http-error";
import { mailFilesOf, mailInputOf } from "@/middlewares/upload-mail-files";
import { validatedQuery } from "@/middlewares/validate";
import type {
  AttachmentParams,
  DeleteMessageQuery,
  FoldersQuery,
  ForwardMessageInput,
  ListMessagesQuery,
  MessageParams,
  MessageQuery,
  ReplyMessageInput,
  SendMessageInput,
  UpdateMessageInput,
} from "@/modules/mail/mail.schema";
import {
  deleteMessageService,
  downloadAttachmentService,
  forwardMessageService,
  getMessageService,
  listFoldersService,
  listMessagesService,
  replyMessageService,
  sendMessageService,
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

export const listFoldersController = async (req: Request, res: Response) => {
  return sendSuccessResponse(res, await listFoldersService(currentUserId(req), validatedQuery<FoldersQuery>(req)));
};

export const listMessagesController = async (req: Request, res: Response) => {
  return sendSuccessResponse(
    res,
    await listMessagesService(currentUserId(req), validatedQuery<ListMessagesQuery>(req)),
  );
};

export const getMessageController = async (req: Request<MessageParams>, res: Response) => {
  return sendSuccessResponse(
    res,
    await getMessageService(currentUserId(req), req.params.messageId, validatedQuery<MessageQuery>(req)),
  );
};

export const updateMessageController = async (
  req: Request<MessageParams, unknown, UpdateMessageInput>,
  res: Response,
) => {
  return sendSuccessResponse(res, await updateMessageService(currentUserId(req), req.params.messageId, req.body));
};

export const deleteMessageController = async (req: Request<MessageParams>, res: Response) => {
  await deleteMessageService(currentUserId(req), req.params.messageId, validatedQuery<DeleteMessageQuery>(req));
  return res.status(204).end();
};

export const downloadAttachmentController = async (req: Request<AttachmentParams>, res: Response) => {
  const file = await downloadAttachmentService(currentUserId(req), req.params);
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

export const sendMessageController = async (req: Request, res: Response) => {
  return sendSuccessResponse(
    res,
    await sendMessageService(currentUserId(req), mailInputOf<SendMessageInput>(res), mailFilesOf(res)),
    202,
  );
};

export const replyMessageController = async (req: Request<MessageParams>, res: Response) => {
  return sendSuccessResponse(
    res,
    await replyMessageService(
      currentUserId(req),
      req.params.messageId,
      mailInputOf<ReplyMessageInput>(res),
      mailFilesOf(res),
    ),
    202,
  );
};

export const forwardMessageController = async (req: Request<MessageParams>, res: Response) => {
  return sendSuccessResponse(
    res,
    await forwardMessageService(
      currentUserId(req),
      req.params.messageId,
      mailInputOf<ForwardMessageInput>(res),
      mailFilesOf(res),
    ),
    202,
  );
};
