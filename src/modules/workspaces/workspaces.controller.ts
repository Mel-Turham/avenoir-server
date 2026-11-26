import type { Request, Response } from "express";
import type { z } from "zod";
import { sendSuccessResponse } from "@/lib/api-response";
import { HttpError } from "@/lib/http-error";
import type { PaginationQuery } from "@/lib/pagination";
import { validatedQuery } from "@/middlewares/validate";
import type {
  CreateWorkspaceInput,
  InvitationListQuery,
  InviteInput,
  invitationParamsSchema,
  invitationTokenParamsSchema,
  memberParamsSchema,
  receivedInvitationParamsSchema,
  TransferOwnershipInput,
  UpdateMemberInput,
  UpdateWorkspaceInput,
  workspaceParamsSchema,
} from "@/modules/workspaces/workspaces.schema";
import {
  acceptInvitationService,
  acceptReceivedInvitationService,
  createWorkspaceService,
  declineInvitationService,
  declineReceivedInvitationService,
  deleteWorkspaceService,
  getMemberService,
  getWorkspaceService,
  listInvitationsService,
  listMembersService,
  listReceivedInvitationsService,
  listWorkspacesService,
  previewInvitationService,
  removeMemberService,
  removeWorkspaceImageService,
  resendInvitationService,
  revokeInvitationService,
  sendInvitationsService,
  transferOwnershipService,
  updateMemberService,
  updateWorkspaceImageService,
  updateWorkspaceService,
} from "@/modules/workspaces/workspaces.service";

type WorkspaceParams = z.infer<typeof workspaceParamsSchema>;
type MemberParams = z.infer<typeof memberParamsSchema>;
type InvitationParams = z.infer<typeof invitationParamsSchema>;
type TokenParams = z.infer<typeof invitationTokenParamsSchema>;
type ReceivedParams = z.infer<typeof receivedInvitationParamsSchema>;

const currentUserId = (req: Pick<Request, "userId">) => {
  if (!req.userId) throw new HttpError(401, "Authentification requise");
  return req.userId;
};

export const listWorkspacesController = async (
  req: Request,
  res: Response,
) => {
  const result = await listWorkspacesService(
    currentUserId(req),
    validatedQuery<PaginationQuery>(req),
  );
  return sendSuccessResponse(res, result);
};

export const createWorkspaceController = async (
  req: Request<unknown, unknown, CreateWorkspaceInput>,
  res: Response,
) => {
  const workspace = await createWorkspaceService(currentUserId(req), req.body);
  return sendSuccessResponse(res, { workspace }, 201);
};

export const getWorkspaceController = async (
  req: Request<WorkspaceParams>,
  res: Response,
) => {
  const workspace = await getWorkspaceService(
    currentUserId(req),
    req.params.workspaceId,
  );
  return sendSuccessResponse(res, { workspace });
};

export const updateWorkspaceController = async (
  req: Request<WorkspaceParams, unknown, UpdateWorkspaceInput>,
  res: Response,
) => {
  const workspace = await updateWorkspaceService(
    currentUserId(req),
    req.params.workspaceId,
    req.body,
  );
  return sendSuccessResponse(res, { workspace });
};

export const deleteWorkspaceController = async (
  req: Request<WorkspaceParams>,
  res: Response,
) => {
  await deleteWorkspaceService(currentUserId(req), req.params.workspaceId);
  return res.status(204).end();
};

export const transferOwnershipController = async (
  req: Request<WorkspaceParams, unknown, TransferOwnershipInput>,
  res: Response,
) => {
  const workspace = await transferOwnershipService(
    currentUserId(req),
    req.params.workspaceId,
    req.body,
  );
  return sendSuccessResponse(res, { workspace });
};

export const listMembersController = async (
  req: Request<WorkspaceParams>,
  res: Response,
) => {
  const result = await listMembersService(
    currentUserId(req),
    req.params.workspaceId,
    validatedQuery<PaginationQuery>(req),
  );
  return sendSuccessResponse(res, result);
};

export const getMemberController = async (
  req: Request<MemberParams>,
  res: Response,
) => {
  const { member, membership } = await getMemberService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.memberId,
  );
  return sendSuccessResponse(res, { member, membership });
};

export const updateMemberController = async (
  req: Request<MemberParams, unknown, UpdateMemberInput>,
  res: Response,
) => {
  const { member, membership } = await updateMemberService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.memberId,
    req.body,
  );
  return sendSuccessResponse(res, { member, membership });
};

export const removeMemberController = async (
  req: Request<MemberParams>,
  res: Response,
) => {
  await removeMemberService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.memberId,
  );
  return res.status(204).end();
};

export const listInvitationsController = async (
  req: Request<WorkspaceParams>,
  res: Response,
) => {
  const result = await listInvitationsService(
    currentUserId(req),
    req.params.workspaceId,
    validatedQuery<InvitationListQuery>(req),
  );
  return sendSuccessResponse(res, result);
};

export const sendInvitationsController = async (
  req: Request<WorkspaceParams, unknown, InviteInput>,
  res: Response,
) => {
  const invitations = await sendInvitationsService(
    currentUserId(req),
    req.params.workspaceId,
    req.body,
  );
  return sendSuccessResponse(res, { invitations }, 201);
};

export const resendInvitationController = async (
  req: Request<InvitationParams>,
  res: Response,
) => {
  const invitation = await resendInvitationService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.invitationId,
  );
  return sendSuccessResponse(res, { invitation });
};

export const revokeInvitationController = async (
  req: Request<InvitationParams>,
  res: Response,
) => {
  const invitation = await revokeInvitationService(
    currentUserId(req),
    req.params.workspaceId,
    req.params.invitationId,
  );
  return sendSuccessResponse(res, { invitation });
};

export const previewInvitationController = async (
  req: Request<TokenParams>,
  res: Response,
) => {
  const invitation = await previewInvitationService(req.params.token);
  return sendSuccessResponse(res, { invitation });
};

export const acceptInvitationController = async (
  req: Request<TokenParams>,
  res: Response,
) => {
  const workspace = await acceptInvitationService(
    currentUserId(req),
    req.params.token,
  );
  return sendSuccessResponse(res, { workspace });
};

export const declineInvitationController = async (
  req: Request<TokenParams>,
  res: Response,
) => {
  const invitation = await declineInvitationService(req.params.token);
  return sendSuccessResponse(res, { invitation });
};

export const listReceivedInvitationsController = async (
  req: Request,
  res: Response,
) => {
  const result = await listReceivedInvitationsService(
    currentUserId(req),
    validatedQuery<PaginationQuery>(req),
  );
  return sendSuccessResponse(res, result);
};

export const acceptReceivedInvitationController = async (
  req: Request<ReceivedParams>,
  res: Response,
) => {
  const workspace = await acceptReceivedInvitationService(
    currentUserId(req),
    req.params.invitationId,
  );
  return sendSuccessResponse(res, { workspace });
};

export const declineReceivedInvitationController = async (
  req: Request<ReceivedParams>,
  res: Response,
) => {
  const invitation = await declineReceivedInvitationService(
    currentUserId(req),
    req.params.invitationId,
  );
  return sendSuccessResponse(res, { invitation });
};

export const updateWorkspaceImageController = async (
  req: Request<WorkspaceParams>,
  res: Response,
) => {
  if (!req.file) throw new HttpError(422, "Image requise");
  const workspace = await updateWorkspaceImageService(
    currentUserId(req),
    req.params.workspaceId,
    req.file.buffer,
  );
  return sendSuccessResponse(res, { workspace });
};

export const removeWorkspaceImageController = async (
  req: Request<WorkspaceParams>,
  res: Response,
) => {
  const workspace = await removeWorkspaceImageService(
    currentUserId(req),
    req.params.workspaceId,
  );
  return sendSuccessResponse(res, { workspace });
};
