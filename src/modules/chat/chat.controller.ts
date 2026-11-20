import type { Request, Response } from "express";
import type { z } from "zod";
import { sendSuccessResponse } from "@/lib/api-response";
import { HttpError } from "@/lib/http-error";
import type { ChatUpload } from "@/middlewares/upload-chat-files";
import { validatedQuery } from "@/middlewares/validate";
import {
  type AddMembersInput,
  type AttachmentListQuery,
  type ConversationMemberParams,
  type ConversationListQuery,
  type ConversationParams,
  type CreateConversationInput,
  type MessageListQuery,
  type MessageParams,
  type PinInput,
  type SendMessageInput,
  type UpdateConversationInput,
  uploadMetaSchema,
} from "@/modules/chat/chat.schema";
import {
  addGroupMembersService,
  createConversationService,
  deleteMessageService,
  getConversationService,
  listAttachmentsService,
  listConversationsService,
  listMessagesService,
  markReadService,
  removeConversationImageService,
  removeGroupMemberService,
  sendMessageService,
  setPinnedService,
  updateConversationImageService,
  updateConversationService,
  uploadAttachmentsService,
} from "@/modules/chat/chat.service";
import type { workspaceParamsSchema } from "@/modules/workspaces/workspaces.schema";

type WorkspaceParams = z.infer<typeof workspaceParamsSchema>;

const currentUserId = (req: Pick<Request, "userId">) => {
  if (!req.userId) throw new HttpError(401, "Authentification requise");
  return req.userId;
};

export const listConversationsController = async (
  req: Request<WorkspaceParams>,
  res: Response,
) => {
  const result = await listConversationsService(
    currentUserId(req),
    req.params.workspaceId,
    validatedQuery<ConversationListQuery>(req),
  );
  return sendSuccessResponse(res, result);
};

export const createConversationController = async (
  req: Request<WorkspaceParams, unknown, CreateConversationInput>,
  res: Response,
) => {
  const { created, conversation } = await createConversationService(
    currentUserId(req),
    req.params.workspaceId,
    req.body,
  );
  return sendSuccessResponse(res, { conversation }, created ? 201 : 200);
};

export const getConversationController = async (
  req: Request<ConversationParams>,
  res: Response,
) => {
  const conversation = await getConversationService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.conversationId,
  );
  return sendSuccessResponse(res, { conversation });
};

export const updateConversationController = async (
  req: Request<ConversationParams, unknown, UpdateConversationInput>,
  res: Response,
) => {
  const conversation = await updateConversationService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.conversationId,
    req.body,
  );
  return sendSuccessResponse(res, { conversation });
};

export const updateConversationImageController = async (
  req: Request<ConversationParams>,
  res: Response,
) => {
  if (!req.file) throw new HttpError(422, "Image requise");
  const conversation = await updateConversationImageService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.conversationId,
    req.file.buffer,
  );
  return sendSuccessResponse(res, { conversation });
};

export const removeConversationImageController = async (
  req: Request<ConversationParams>,
  res: Response,
) => {
  const conversation = await removeConversationImageService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.conversationId,
  );
  return sendSuccessResponse(res, { conversation });
};

export const addGroupMembersController = async (
  req: Request<ConversationParams, unknown, AddMembersInput>,
  res: Response,
) => {
  const conversation = await addGroupMembersService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.conversationId,
    req.body,
  );
  return sendSuccessResponse(res, { conversation });
};

export const removeGroupMemberController = async (
  req: Request<ConversationMemberParams>,
  res: Response,
) => {
  await removeGroupMemberService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.conversationId,
    req.params.memberId,
  );
  return res.status(204).end();
};

export const setPinnedController = async (
  req: Request<ConversationParams, unknown, PinInput>,
  res: Response,
) => {
  const result = await setPinnedService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.conversationId,
    req.body.pinned,
  );
  return sendSuccessResponse(res, result);
};

export const markReadController = async (
  req: Request<ConversationParams>,
  res: Response,
) => {
  const read = await markReadService(
    currentUserId(req),
    req.params.conversationId,
    req.params.workspaceId,
  );
  return sendSuccessResponse(res, { read });
};

export const listMessagesController = async (
  req: Request<ConversationParams>,
  res: Response,
) => {
  const result = await listMessagesService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.conversationId,
    validatedQuery<MessageListQuery>(req),
  );
  return sendSuccessResponse(res, result);
};

export const sendMessageController = async (
  req: Request<ConversationParams, unknown, SendMessageInput>,
  res: Response,
) => {
  const message = await sendMessageService(
    currentUserId(req),
    req.params.conversationId,
    req.body,
    req.params.workspaceId,
  );
  return sendSuccessResponse(res, { message }, 201);
};

export const deleteMessageController = async (
  req: Request<MessageParams>,
  res: Response,
) => {
  await deleteMessageService(
    currentUserId(req),
    req.params.conversationId,
    req.params.messageId,
    req.params.workspaceId,
  );
  return res.status(204).end();
};

export const uploadAttachmentsController = async (
  req: Request<ConversationParams>,
  res: Response,
) => {
  const meta = uploadMetaSchema.safeParse(req.body ?? {});
  if (!meta.success) {
    throw new HttpError(
      422,
      "Données invalides",
      meta.error.issues.map((issue) => ({
        source: "body" as const,
        field: issue.path.join("."),
        message: issue.message,
      })),
    );
  }
  const result = await uploadAttachmentsService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.conversationId,
    res.locals.chatUploads as ChatUpload[],
    meta.data,
  );
  return sendSuccessResponse(res, result, 201);
};

export const listAttachmentsController = async (
  req: Request<ConversationParams>,
  res: Response,
) => {
  const result = await listAttachmentsService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.conversationId,
    validatedQuery<AttachmentListQuery>(req),
  );
  return sendSuccessResponse(res, result);
};
