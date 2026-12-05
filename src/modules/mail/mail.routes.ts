import { Router } from "express";
import { mailAccountLimiter, mailDiscoverLimiter, mailSendLimiter } from "@/middlewares/rate-limit";
import { requireAuth } from "@/middlewares/require-auth";
import { uploadMailMessage } from "@/middlewares/upload-mail-files";
import { validate } from "@/middlewares/validate";
import {
  createAccountController,
  deleteAccountController,
  discoverController,
  deleteMessageController,
  downloadAttachmentController,
  forwardMessageController,
  getMessageController,
  getThreadController,
  listAccountsController,
  listFoldersController,
  listMessagesController,
  replyMessageController,
  sendMessageController,
  listTrustedSendersController,
  trustSenderController,
  untrustSenderController,
  unifiedInboxController,
  updateAccountController,
  updateMessageController,
} from "@/modules/mail/mail.controller";
import {
  accountParamsSchema,
  attachmentParamsSchema,
  createAccountSchema,
  deleteMessageQuerySchema,
  discoverSchema,
  foldersQuerySchema,
  forwardMessageSchema,
  listMessagesQuerySchema,
  messageParamsSchema,
  messageQuerySchema,
  replyMessageSchema,
  sendMessageSchema,
  trustedSenderParamsSchema,
  trustSenderSchema,
  unifiedInboxQuerySchema,
  updateAccountSchema,
  updateMessageSchema,
} from "@/modules/mail/mail.schema";

export const mailRouter = Router();
mailRouter.use(requireAuth);

const ACCOUNT = "/accounts/:accountId";
const MESSAGE = `${ACCOUNT}/messages/:messageId`;

mailRouter.post("/discover", mailDiscoverLimiter, validate({ body: discoverSchema }), discoverController);
mailRouter.get("/inbox", validate({ query: unifiedInboxQuerySchema }), unifiedInboxController);
mailRouter.get("/trusted-senders", listTrustedSendersController);
mailRouter.post("/trusted-senders", validate({ body: trustSenderSchema }), trustSenderController);
mailRouter.delete(
  "/trusted-senders/:email",
  validate({ params: trustedSenderParamsSchema }),
  untrustSenderController,
);
mailRouter.get("/accounts", listAccountsController);
mailRouter.post("/accounts", mailAccountLimiter, validate({ body: createAccountSchema }), createAccountController);
mailRouter.patch(
  ACCOUNT,
  mailAccountLimiter,
  validate({ params: accountParamsSchema, body: updateAccountSchema }),
  updateAccountController,
);
mailRouter.delete(ACCOUNT, validate({ params: accountParamsSchema }), deleteAccountController);

mailRouter.get(
  `${ACCOUNT}/folders`,
  validate({ params: accountParamsSchema, query: foldersQuerySchema }),
  listFoldersController,
);
mailRouter.get(
  `${ACCOUNT}/messages`,
  validate({ params: accountParamsSchema, query: listMessagesQuerySchema }),
  listMessagesController,
);
mailRouter.post(
  `${ACCOUNT}/messages`,
  mailSendLimiter,
  validate({ params: accountParamsSchema }),
  uploadMailMessage(sendMessageSchema),
  sendMessageController,
);
mailRouter.get(MESSAGE, validate({ params: messageParamsSchema, query: messageQuerySchema }), getMessageController);
mailRouter.get(
  `${MESSAGE}/thread`,
  validate({ params: messageParamsSchema, query: messageQuerySchema }),
  getThreadController,
);
mailRouter.patch(MESSAGE, validate({ params: messageParamsSchema, body: updateMessageSchema }), updateMessageController);
mailRouter.delete(
  MESSAGE,
  validate({ params: messageParamsSchema, query: deleteMessageQuerySchema }),
  deleteMessageController,
);
mailRouter.get(
  `${MESSAGE}/attachments/:attachmentId`,
  validate({ params: attachmentParamsSchema }),
  downloadAttachmentController,
);
mailRouter.post(
  `${MESSAGE}/reply`,
  mailSendLimiter,
  validate({ params: messageParamsSchema }),
  uploadMailMessage(replyMessageSchema),
  replyMessageController,
);
mailRouter.post(
  `${MESSAGE}/forward`,
  mailSendLimiter,
  validate({ params: messageParamsSchema }),
  uploadMailMessage(forwardMessageSchema),
  forwardMessageController,
);
