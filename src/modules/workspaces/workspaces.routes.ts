import { Router } from "express";
import {
  invitationLimiter,
  tokenLimiter,
  workspaceImageLimiter,
} from "@/middlewares/rate-limit";
import { paginationQuerySchema } from "@/lib/pagination";
import { requireAuth } from "@/middlewares/require-auth";
import { uploadImage } from "@/middlewares/upload-image";
import { validate } from "@/middlewares/validate";
import {
  acceptInvitationController,
  acceptReceivedInvitationController,
  createWorkspaceController,
  declineInvitationController,
  declineReceivedInvitationController,
  deleteWorkspaceController,
  getMemberController,
  getWorkspaceController,
  listInvitationsController,
  listMembersController,
  listReceivedInvitationsController,
  listWorkspacesController,
  previewInvitationController,
  removeMemberController,
  removeWorkspaceImageController,
  resendInvitationController,
  revokeInvitationController,
  sendInvitationsController,
  transferOwnershipController,
  updateMemberController,
  updateWorkspaceController,
  updateWorkspaceImageController,
} from "@/modules/workspaces/workspaces.controller";
import {
  createWorkspaceSchema,
  invitationListQuerySchema,
  invitationParamsSchema,
  invitationTokenParamsSchema,
  inviteSchema,
  memberParamsSchema,
  receivedInvitationParamsSchema,
  transferOwnershipSchema,
  updateMemberSchema,
  updateWorkspaceSchema,
  workspaceParamsSchema,
} from "@/modules/workspaces/workspaces.schema";

export const workspaceRouter = Router();
workspaceRouter.use(requireAuth);

const ws = validate({ params: workspaceParamsSchema });
const member = validate({ params: memberParamsSchema });
const invitation = validate({ params: invitationParamsSchema });

workspaceRouter.get(
  "/",
  validate({ query: paginationQuerySchema }),
  listWorkspacesController,
);
workspaceRouter.post(
  "/",
  validate({ body: createWorkspaceSchema }),
  createWorkspaceController,
);
workspaceRouter.get("/:workspaceId", ws, getWorkspaceController);
workspaceRouter.patch(
  "/:workspaceId",
  validate({ params: workspaceParamsSchema, body: updateWorkspaceSchema }),
  updateWorkspaceController,
);
workspaceRouter.delete("/:workspaceId", ws, deleteWorkspaceController);
workspaceRouter.post(
  "/:workspaceId/transfer-ownership",
  validate({ params: workspaceParamsSchema, body: transferOwnershipSchema }),
  transferOwnershipController,
);

workspaceRouter.put(
  "/:workspaceId/image",
  ws,
  workspaceImageLimiter,
  uploadImage("image"),
  updateWorkspaceImageController,
);
workspaceRouter.delete("/:workspaceId/image", ws, removeWorkspaceImageController);

workspaceRouter.get(
  "/:workspaceId/members",
  validate({ params: workspaceParamsSchema, query: paginationQuerySchema }),
  listMembersController,
);
workspaceRouter.get(
  "/:workspaceId/members/:memberId",
  member,
  getMemberController,
);
workspaceRouter.patch(
  "/:workspaceId/members/:memberId",
  validate({ params: memberParamsSchema, body: updateMemberSchema }),
  updateMemberController,
);
workspaceRouter.delete(
  "/:workspaceId/members/:memberId",
  member,
  removeMemberController,
);

workspaceRouter.get(
  "/:workspaceId/invitations",
  validate({ params: workspaceParamsSchema, query: invitationListQuerySchema }),
  listInvitationsController,
);
workspaceRouter.post(
  "/:workspaceId/invitations",
  invitationLimiter,
  validate({ params: workspaceParamsSchema, body: inviteSchema }),
  sendInvitationsController,
);
workspaceRouter.post(
  "/:workspaceId/invitations/:invitationId/resend",
  invitationLimiter,
  invitation,
  resendInvitationController,
);
workspaceRouter.delete(
  "/:workspaceId/invitations/:invitationId",
  invitation,
  revokeInvitationController,
);

export const invitationRouter = Router();
const token = validate({ params: invitationTokenParamsSchema });

invitationRouter.get("/:token", tokenLimiter, token, previewInvitationController);
invitationRouter.post(
  "/:token/accept",
  tokenLimiter,
  requireAuth,
  token,
  acceptInvitationController,
);
invitationRouter.post(
  "/:token/decline",
  tokenLimiter,
  token,
  declineInvitationController,
);

export const receivedInvitationRouter = Router();
receivedInvitationRouter.use(requireAuth);
const received = validate({ params: receivedInvitationParamsSchema });

receivedInvitationRouter.get(
  "/",
  validate({ query: paginationQuerySchema }),
  listReceivedInvitationsController,
);
receivedInvitationRouter.post(
  "/:invitationId/accept",
  received,
  acceptReceivedInvitationController,
);
receivedInvitationRouter.post(
  "/:invitationId/decline",
  received,
  declineReceivedInvitationController,
);
