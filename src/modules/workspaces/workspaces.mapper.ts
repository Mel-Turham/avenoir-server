import type {
  InvitationStatus,
  User,
  Workspace,
  WorkspaceInvitation,
  WorkspaceMember,
  WorkspaceRole,
} from "@/models";
import { permissionsOf } from "@/lib/permissions";
import { toPublicUser } from "@/modules/users/users.mapper";

export const toPublicWorkspace = (
  workspace: Workspace,
  myRole: WorkspaceRole,
  memberCount: number,
) => ({
  id: workspace.id,
  name: workspace.name,
  color: workspace.color,
  image: workspace.image,
  kind: workspace.kind,
  myRole,
  permissions: permissionsOf(myRole),
  memberCount,
  createdAt: workspace.createdAt,
  updatedAt: workspace.updatedAt,
});

export const toMember = (user: User, membership: WorkspaceMember) => {
  const profile = toPublicUser(user);
  return {
    id: profile.id,
    name: profile.name ?? profile.email,
    email: profile.email,
    phone: profile.phone,
    role: membership.jobTitle,
    department: membership.department,
    location: profile.location,
    initials: profile.initials,
    color: profile.color,
    status: profile.status,
    workHours: profile.workHours,
    userAvatar: profile.userAvatar,
  };
};

export const toMembership = (membership: WorkspaceMember) => ({
  memberId: membership.userId,
  role: membership.role,
  joinedAt: membership.joinedAt,
});

export const invitationStatus = (
  invitation: Pick<WorkspaceInvitation, "status" | "expiresAt">,
  now = new Date(),
): InvitationStatus =>
  invitation.status === "pending" && invitation.expiresAt <= now
    ? "expired"
    : invitation.status;

export const toInvitation = (invitation: WorkspaceInvitation) => ({
  id: invitation.id,
  email: invitation.email,
  role: invitation.role as Exclude<WorkspaceRole, "owner">,
  ...(invitation.message ? { message: invitation.message } : {}),
  status: invitationStatus(invitation),
  invitedById: invitation.invitedById,
  invitedAt: invitation.invitedAt,
  expiresAt: invitation.expiresAt,
  respondedAt: invitation.respondedAt,
});

export const toReceivedInvitation = (
  invitation: WorkspaceInvitation,
  workspace: Pick<Workspace, "id" | "name" | "color" | "image">,
  invitedBy: string | null,
) => ({
  id: invitation.id,
  email: invitation.email,
  role: invitation.role as Exclude<WorkspaceRole, "owner">,
  ...(invitation.message ? { message: invitation.message } : {}),
  status: invitationStatus(invitation),
  invitedAt: invitation.invitedAt,
  expiresAt: invitation.expiresAt,
  respondedAt: invitation.respondedAt,
  workspace: {
    id: workspace.id,
    name: workspace.name,
    color: workspace.color,
    image: workspace.image,
  },
  invitedBy,
});
