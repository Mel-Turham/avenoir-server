import { type RequestHandler, Router } from "express";
import { HttpError } from "@/lib/http-error";
import { chatMessageLimiter, chatUploadLimiter } from "@/middlewares/rate-limit";
import { requireAuth } from "@/middlewares/require-auth";
import { uploadChatFiles } from "@/middlewares/upload-chat-files";
import { validate } from "@/middlewares/validate";
import {
  createConversationController,
  deleteMessageController,
  getConversationController,
  listAttachmentsController,
  listConversationsController,
  listMessagesController,
  markReadController,
  sendMessageController,
  setPinnedController,
  updateConversationController,
  uploadAttachmentsController,
} from "@/modules/chat/chat.controller";
import {
  attachmentListQuerySchema,
  conversationListQuerySchema,
  conversationParamsSchema,
  createConversationSchema,
  messageListQuerySchema,
  messageParamsSchema,
  pinSchema,
  sendMessageSchema,
  updateConversationSchema,
} from "@/modules/chat/chat.schema";
import { conversationAccess } from "@/modules/chat/chat.service";
import { workspaceParamsSchema } from "@/modules/workspaces/workspaces.schema";

const requireConversation: RequestHandler = async (req, _res, next) => {
  if (!req.userId) throw new HttpError(401, "Authentification requise");
  const { workspaceId, conversationId } = req.params as Record<string, string>;
  await conversationAccess(req.userId, conversationId as string, workspaceId);
  next();
};

export const chatRouter = Router({ mergeParams: true });
chatRouter.use(requireAuth);

chatRouter.get(
  "/conversations",
  validate({ params: workspaceParamsSchema, query: conversationListQuerySchema }),
  listConversationsController,
);
chatRouter.post(
  "/conversations",
  validate({ params: workspaceParamsSchema, body: createConversationSchema }),
  createConversationController,
);
chatRouter.get(
  "/conversations/:conversationId",
  validate({ params: conversationParamsSchema }),
  getConversationController,
);
chatRouter.patch(
  "/conversations/:conversationId",
  validate({ params: conversationParamsSchema, body: updateConversationSchema }),
  updateConversationController,
);
chatRouter.put(
  "/conversations/:conversationId/pin",
  validate({ params: conversationParamsSchema, body: pinSchema }),
  setPinnedController,
);
chatRouter.post(
  "/conversations/:conversationId/read",
  validate({ params: conversationParamsSchema }),
  markReadController,
);
chatRouter.get(
  "/conversations/:conversationId/messages",
  validate({ params: conversationParamsSchema, query: messageListQuerySchema }),
  listMessagesController,
);
chatRouter.post(
  "/conversations/:conversationId/messages",
  chatMessageLimiter,
  validate({ params: conversationParamsSchema, body: sendMessageSchema }),
  sendMessageController,
);
chatRouter.delete(
  "/conversations/:conversationId/messages/:messageId",
  validate({ params: messageParamsSchema }),
  deleteMessageController,
);
chatRouter.get(
  "/conversations/:conversationId/attachments",
  validate({ params: conversationParamsSchema, query: attachmentListQuerySchema }),
  listAttachmentsController,
);
chatRouter.post(
  "/conversations/:conversationId/attachments",
  chatUploadLimiter,
  validate({ params: conversationParamsSchema }),
  requireConversation,
  uploadChatFiles("files"),
  uploadAttachmentsController,
);
