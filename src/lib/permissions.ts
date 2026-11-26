import { HttpError } from "@/lib/http-error";
import type { WorkspaceRole } from "@/models";

export const PERMISSIONS = [
  "workspace:update",
  "workspace:delete",
  "workspace:transfer",
  "members:manage",
  "admins:manage",
  "invitations:manage",
  "boards:manage",
  "categories:manage",
  "tasks:delete:any",
  "events:edit:any",
  "groups:manage:any",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const OWNER: readonly WorkspaceRole[] = ["owner"];
const MANAGERS: readonly WorkspaceRole[] = ["owner", "admin"];

const GRANTS: Record<Permission, readonly WorkspaceRole[]> = {
  "workspace:update": MANAGERS,
  "workspace:delete": OWNER,
  "workspace:transfer": OWNER,
  "members:manage": MANAGERS,
  "admins:manage": OWNER,
  "invitations:manage": MANAGERS,
  "boards:manage": MANAGERS,
  "categories:manage": MANAGERS,
  "tasks:delete:any": MANAGERS,
  "events:edit:any": MANAGERS,
  "groups:manage:any": MANAGERS,
};

export const FORBIDDEN = "Vous n'avez pas les droits pour cette action";

export const can = (role: WorkspaceRole, permission: Permission) =>
  GRANTS[permission].includes(role);

export const canOrOwns = (
  role: WorkspaceRole,
  permission: Permission,
  ownerId: string | null,
  userId: string,
) => ownerId === userId || can(role, permission);

export const assertCan = (
  role: WorkspaceRole,
  permission: Permission,
  message = FORBIDDEN,
) => {
  if (!can(role, permission)) throw new HttpError(403, message);
};

export const rolesWith = (permission: Permission) => [...GRANTS[permission]];

export const permissionsOf = (role: WorkspaceRole) =>
  PERMISSIONS.filter((permission) => can(role, permission));

export const canManageRole = (actor: WorkspaceRole, target: WorkspaceRole) => {
  if (target === "owner") return false;
  return can(actor, target === "admin" ? "admins:manage" : "members:manage");
};
