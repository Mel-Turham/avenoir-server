import { Router } from "express";
import { mailSendLimiter } from "@/middlewares/rate-limit";
import { requireAuth } from "@/middlewares/require-auth";
import { uploadMailMessage } from "@/middlewares/upload-mail-files";
import { validate } from "@/middlewares/validate";
import {
  deleteMessageController,
  downloadAttachmentController,
  forwardMessageController,
  getMessageController,
  listFoldersController,
  listMessagesController,
  replyMessageController,
  sendMessageController,
  updateMessageController,
} from "@/modules/mail/mail.controller";
import {
  attachmentParamsSchema,
  deleteMessageQuerySchema,
  foldersQuerySchema,
  forwardMessageSchema,
  listMessagesQuerySchema,
  messageParamsSchema,
  messageQuerySchema,
  replyMessageSchema,
  sendMessageSchema,
  updateMessageSchema,
} from "@/modules/mail/mail.schema";

export const mailRouter = Router();
mailRouter.use(requireAuth);

mailRouter.get("/folders", validate({ query: foldersQuerySchema }), listFoldersController);
mailRouter.get("/messages", validate({ query: listMessagesQuerySchema }), listMessagesController);
mailRouter.post("/messages", mailSendLimiter, uploadMailMessage(sendMessageSchema), sendMessageController);
mailRouter.get(
  "/messages/:messageId",
  validate({ params: messageParamsSchema, query: messageQuerySchema }),
  getMessageController,
);
mailRouter.patch(
  "/messages/:messageId",
  validate({ params: messageParamsSchema, body: updateMessageSchema }),
  updateMessageController,
);
mailRouter.delete(
  "/messages/:messageId",
  validate({ params: messageParamsSchema, query: deleteMessageQuerySchema }),
  deleteMessageController,
);
mailRouter.get(
  "/messages/:messageId/attachments/:attachmentId",
  validate({ params: attachmentParamsSchema }),
  downloadAttachmentController,
);
mailRouter.post(
  "/messages/:messageId/reply",
  mailSendLimiter,
  validate({ params: messageParamsSchema }),
  uploadMailMessage(replyMessageSchema),
  replyMessageController,
);
mailRouter.post(
  "/messages/:messageId/forward",
  mailSendLimiter,
  validate({ params: messageParamsSchema }),
  uploadMailMessage(forwardMessageSchema),
  forwardMessageController,
);
