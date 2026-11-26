import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  lte,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { db } from "@/config/db";
import { deleteImage, uploadImage } from "@/lib/cloudinary";
import { type ErrorDetail, HttpError } from "@/lib/http-error";
import { logger } from "@/lib/logger";
import {
  assertCan,
  canManageRole,
  FORBIDDEN,
  type Permission,
} from "@/lib/permissions";
import {
  type PaginationQuery,
  pageMeta,
  pageOffset,
} from "@/lib/pagination";
import {
  eventAttendees,
  events,
  type InvitationStatus,
  tasks,
  type User,
  users,
  type WorkspaceInvitation,
  type WorkspaceMember,
  type WorkspaceRole,
  workspaceInvitations,
  workspaceMembers,
  workspaces,
} from "@/models";
import {
  announceMemberRemoved,
  removeFromWorkspaceConversations,
} from "@/modules/chat/chat.service";
import {
  notifyInvitations,
  notifyMemberJoined,
  notifySafely,
  removeInvitationNotifications,
  updateInvitationNotifications,
} from "@/modules/notifications/notifications.service";
import { sendInvitationEmail } from "@/modules/workspaces/emails/send-invitation-email";
import {
  invitationStatus,
  toInvitation,
  toMember,
  toMembership,
  toPublicWorkspace,
  toReceivedInvitation,
} from "@/modules/workspaces/workspaces.mapper";
import { createPersonalWorkspace } from "@/modules/workspaces/personal-workspace";
import { INVITATION_TTL_MS } from "@/modules/workspaces/workspaces.constant";
import type {
  CreateWorkspaceInput,
  InvitationListQuery,
  InvitationStatusFilter,
  InviteInput,
  TransferOwnershipInput,
  UpdateMemberInput,
  UpdateWorkspaceInput,
} from "@/modules/workspaces/workspaces.schema";
import { generateToken, hashToken } from "@/utils";

const WORKSPACE_NOT_FOUND = "Espace introuvable";
const MEMBER_NOT_FOUND = "Membre introuvable";
const INVITATION_NOT_FOUND = "Invitation introuvable";

const invitationExpiry = (from: Date) =>
  new Date(from.getTime() + INVITATION_TTL_MS);

export const getAccess = async (workspaceId: string, userId: string) => {
  const [row] = await db
    .select({ workspace: workspaces, membership: workspaceMembers })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, userId),
      ),
    );
  if (!row) throw new HttpError(404, WORKSPACE_NOT_FOUND);
  return row;
};

export const getAccessWith = async (
  workspaceId: string,
  userId: string,
  permission: Permission,
) => {
  const access = await getAccess(workspaceId, userId);
  assertCan(access.membership.role, permission);
  return access;
};

const assertCanManageRole = (actor: WorkspaceRole, target: WorkspaceRole) => {
  if (!canManageRole(actor, target)) throw new HttpError(403, FORBIDDEN);
};

const countMembers = async (workspaceId: string) => {
  const [row] = await db
    .select({ value: count() })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.workspaceId, workspaceId));
  return row?.value ?? 0;
};

const assertNameAvailable = async (
  userId: string,
  name: string,
  exceptWorkspaceId?: string,
) => {
  const [duplicate] = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .innerJoin(workspaceMembers, eq(workspaceMembers.workspaceId, workspaces.id))
    .where(
      and(
        eq(workspaceMembers.userId, userId),
        sql`lower(${workspaces.name}) = lower(${name})`,
        exceptWorkspaceId ? ne(workspaces.id, exceptWorkspaceId) : undefined,
      ),
    )
    .limit(1);
  if (duplicate) throw new HttpError(409, "Un espace porte déjà ce nom.");
};

export const ensurePersonalWorkspace = async (userId: string) => {
  const existing = await db.query.workspaces.findFirst({
    where: and(eq(workspaces.ownerId, userId), eq(workspaces.kind, "personal")),
    columns: { id: true },
  });
  if (existing) return;

  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { id: true, color: true },
  });
  if (!user) throw new HttpError(401, "Session invalide ou expirée");

  await db.transaction((tx) => createPersonalWorkspace(tx, user));
};

export const listWorkspacesService = async (
  userId: string,
  page: PaginationQuery,
) => {
  await ensurePersonalWorkspace(userId);

  const memberCount = db
    .select({
      workspaceId: workspaceMembers.workspaceId,
      value: count().as("value"),
    })
    .from(workspaceMembers)
    .groupBy(workspaceMembers.workspaceId)
    .as("member_count");

  const rows = await db
    .select({
      workspace: workspaces,
      role: workspaceMembers.role,
      memberCount: memberCount.value,
    })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .innerJoin(memberCount, eq(memberCount.workspaceId, workspaces.id))
    .where(eq(workspaceMembers.userId, userId))
    .orderBy(
      desc(sql`${workspaces.kind} = 'personal'`),
      asc(workspaces.createdAt),
      asc(workspaces.id),
    )
    .limit(page.limit)
    .offset(pageOffset(page));
  const total = await db.$count(
    workspaceMembers,
    eq(workspaceMembers.userId, userId),
  );

  return {
    workspaces: rows.map((r) =>
      toPublicWorkspace(r.workspace, r.role, r.memberCount),
    ),
    pagination: pageMeta(page, total),
  };
};

export const createWorkspaceService = async (
  userId: string,
  { name, color }: CreateWorkspaceInput,
) => {
  await assertNameAvailable(userId, name);

  const workspace = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(workspaces)
      .values({ name, color, kind: "team", ownerId: userId })
      .returning();
    if (!created) throw new HttpError(500, "Impossible de créer l'espace");
    await tx
      .insert(workspaceMembers)
      .values({ workspaceId: created.id, userId, role: "owner" });
    return created;
  });

  return toPublicWorkspace(workspace, "owner", 1);
};

export const getWorkspaceService = async (
  userId: string,
  workspaceId: string,
) => {
  const { workspace, membership } = await getAccess(workspaceId, userId);
  return toPublicWorkspace(
    workspace,
    membership.role,
    await countMembers(workspaceId),
  );
};

export const updateWorkspaceService = async (
  userId: string,
  workspaceId: string,
  input: UpdateWorkspaceInput,
) => {
  const { membership } = await getAccessWith(workspaceId, userId, "workspace:update");
  if (input.name) await assertNameAvailable(userId, input.name, workspaceId);

  const [workspace] = await db
    .update(workspaces)
    .set(input)
    .where(eq(workspaces.id, workspaceId))
    .returning();
  if (!workspace) throw new HttpError(404, WORKSPACE_NOT_FOUND);

  return toPublicWorkspace(
    workspace,
    membership.role,
    await countMembers(workspaceId),
  );
};

export const deleteWorkspaceService = async (
  userId: string,
  workspaceId: string,
) => {
  const { workspace } = await getAccessWith(workspaceId, userId, "workspace:delete");
  if (workspace.kind === "personal") {
    throw new HttpError(400, "L'espace personnel ne peut pas être supprimé.");
  }
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
  if (workspace.image) await removeWorkspaceImageFile(workspaceId);
};

const removeWorkspaceImageFile = (workspaceId: string) =>
  deleteImage("workspace", workspaceId).catch((err) => {
    logger.error({ err }, "Failed to delete workspace image");
  });

export const deleteOwnedWorkspaceImages = async (userId: string) => {
  const owned = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(and(eq(workspaces.ownerId, userId), isNotNull(workspaces.image)));
  await Promise.all(owned.map((w) => removeWorkspaceImageFile(w.id)));
};

export const updateWorkspaceImageService = async (
  userId: string,
  workspaceId: string,
  buffer: Buffer,
) => {
  const { membership } = await getAccessWith(workspaceId, userId, "workspace:update");

  const uploaded = await uploadImage("workspace", workspaceId, buffer).catch(
    (err) => {
      logger.error({ err }, "Failed to upload workspace image");
      throw new HttpError(502, "Impossible d'enregistrer l'image, réessayez.");
    },
  );

  const [workspace] = await db
    .update(workspaces)
    .set({ image: uploaded.secure_url })
    .where(eq(workspaces.id, workspaceId))
    .returning();
  if (!workspace) throw new HttpError(404, WORKSPACE_NOT_FOUND);

  return toPublicWorkspace(
    workspace,
    membership.role,
    await countMembers(workspaceId),
  );
};

export const removeWorkspaceImageService = async (
  userId: string,
  workspaceId: string,
) => {
  const { membership } = await getAccessWith(workspaceId, userId, "workspace:update");

  const [workspace] = await db
    .update(workspaces)
    .set({ image: null })
    .where(eq(workspaces.id, workspaceId))
    .returning();
  if (!workspace) throw new HttpError(404, WORKSPACE_NOT_FOUND);
  await removeWorkspaceImageFile(workspaceId);

  return toPublicWorkspace(
    workspace,
    membership.role,
    await countMembers(workspaceId),
  );
};

const findMemberRow = async (workspaceId: string, memberId: string) => {
  const [row] = await db
    .select({ user: users, membership: workspaceMembers })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, memberId),
      ),
    );
  if (!row) throw new HttpError(404, MEMBER_NOT_FOUND);
  return row;
};

const toMemberPayload = (user: User, membership: WorkspaceMember) => ({
  member: toMember(user, membership),
  membership: toMembership(membership),
});

export const listMembersService = async (
  userId: string,
  workspaceId: string,
  page: PaginationQuery,
) => {
  await getAccess(workspaceId, userId);

  const where = eq(workspaceMembers.workspaceId, workspaceId);
  const [rows, total] = await Promise.all([
    db
      .select({ user: users, membership: workspaceMembers })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(where)
      .orderBy(asc(workspaceMembers.joinedAt), asc(workspaceMembers.userId))
      .limit(page.limit)
      .offset(pageOffset(page)),
    db.$count(workspaceMembers, where),
  ]);

  return {
    members: rows.map((r) => toMember(r.user, r.membership)),
    memberships: rows.map((r) => toMembership(r.membership)),
    pagination: pageMeta(page, total),
  };
};

export const getMemberService = async (
  userId: string,
  workspaceId: string,
  memberId: string,
) => {
  await getAccess(workspaceId, userId);
  const { user, membership } = await findMemberRow(workspaceId, memberId);
  return toMemberPayload(user, membership);
};

export const updateMemberService = async (
  userId: string,
  workspaceId: string,
  memberId: string,
  { role, ...profile }: UpdateMemberInput,
) => {
  const { membership: actor } = await getAccess(workspaceId, userId);
  const target = await findMemberRow(workspaceId, memberId);

  if (role !== undefined) {
    if (target.membership.role === "owner") {
      throw new HttpError(
        400,
        "Le rôle du propriétaire ne change que par un transfert de propriété.",
      );
    }
    assertCanManageRole(actor.role, target.membership.role);
    assertCanManageRole(actor.role, role);
  }
  if (Object.keys(profile).length > 0 && memberId !== userId) {
    assertCanManageRole(actor.role, target.membership.role);
  }

  const [membership] = await db
    .update(workspaceMembers)
    .set({ ...profile, ...(role !== undefined && { role }) })
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, memberId),
      ),
    )
    .returning();
  if (!membership) throw new HttpError(404, MEMBER_NOT_FOUND);

  return toMemberPayload(target.user, membership);
};

export const removeMemberService = async (
  userId: string,
  workspaceId: string,
  memberId: string,
) => {
  const { membership: actor } = await getAccess(workspaceId, userId);
  const target = await findMemberRow(workspaceId, memberId);

  if (target.membership.role === "owner") {
    throw new HttpError(
      400,
      "Le propriétaire ne peut ni quitter ni être retiré de l'espace : transférez d'abord la propriété à un admin.",
    );
  }
  if (memberId !== userId) assertCanManageRole(actor.role, target.membership.role);

  const leftConversations = await db.transaction(async (tx) => {
    const conversationIds = await removeFromWorkspaceConversations(tx, workspaceId, memberId);
    await tx
      .delete(eventAttendees)
      .where(
        and(
          eq(eventAttendees.userId, memberId),
          inArray(
            eventAttendees.eventId,
            tx
              .select({ id: events.id })
              .from(events)
              .where(eq(events.workspaceId, workspaceId)),
          ),
        ),
      );
    await tx
      .update(tasks)
      .set({ assigneeId: null })
      .where(
        and(eq(tasks.workspaceId, workspaceId), eq(tasks.assigneeId, memberId)),
      );
    await tx
      .delete(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, memberId),
        ),
      );
    return conversationIds;
  });
  announceMemberRemoved(memberId, leftConversations);
};

export const transferOwnershipService = async (
  userId: string,
  workspaceId: string,
  { memberId }: TransferOwnershipInput,
) => {
  const { workspace } = await getAccessWith(
    workspaceId,
    userId,
    "workspace:transfer",
  );
  if (workspace.kind === "personal") {
    throw new HttpError(
      400,
      "La propriété de l'espace personnel ne peut pas être transférée.",
    );
  }
  if (memberId === userId) {
    throw new HttpError(400, "Vous êtes déjà propriétaire de cet espace.");
  }
  const target = await findMemberRow(workspaceId, memberId);
  if (target.membership.role !== "admin") {
    throw new HttpError(
      400,
      "La propriété ne peut être transférée qu'à un admin de l'espace.",
    );
  }

  const updated = await db.transaction(async (tx) => {
    const roleOf = (memberUserId: string, role: WorkspaceRole) =>
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, memberUserId),
        eq(workspaceMembers.role, role),
      );
    const [demoted] = await tx
      .update(workspaceMembers)
      .set({ role: "admin" })
      .where(roleOf(userId, "owner"))
      .returning({ userId: workspaceMembers.userId });
    const [promoted] = await tx
      .update(workspaceMembers)
      .set({ role: "owner" })
      .where(roleOf(memberId, "admin"))
      .returning({ userId: workspaceMembers.userId });
    if (!demoted || !promoted) {
      throw new HttpError(409, "Les rôles viennent de changer, réessayez.");
    }
    const [next] = await tx
      .update(workspaces)
      .set({ ownerId: memberId })
      .where(eq(workspaces.id, workspaceId))
      .returning();
    return next;
  });
  if (!updated) throw new HttpError(404, WORKSPACE_NOT_FOUND);

  return toPublicWorkspace(updated, "admin", await countMembers(workspaceId));
};

const STATUS_ERRORS: Record<Exclude<InvitationStatus, "pending">, string> = {
  accepted: "Cette invitation a déjà été acceptée.",
  declined: "Cette invitation a été refusée.",
  revoked: "Cette invitation a été annulée.",
  expired: "Cette invitation a expiré.",
};

const CHANGED = "L'invitation vient de changer, réessayez.";

const assertPending = (invitation: WorkspaceInvitation) => {
  const status = invitationStatus(invitation);
  if (status !== "pending") throw new HttpError(410, STATUS_ERRORS[status]);
};

const assertUnanswered = (invitation: WorkspaceInvitation) => {
  if (invitation.status !== "pending") {
    throw new HttpError(410, STATUS_ERRORS[invitation.status]);
  }
};

const invitationWhere = (workspaceId: string, invitationId: string) =>
  and(
    eq(workspaceInvitations.id, invitationId),
    eq(workspaceInvitations.workspaceId, workspaceId),
  );

const statusFilter = (status: InvitationStatusFilter | undefined, now: Date) => {
  switch (status) {
    case undefined:
      return eq(workspaceInvitations.status, "pending");
    case "all":
      return undefined;
    case "pending":
      return and(
        eq(workspaceInvitations.status, "pending"),
        gt(workspaceInvitations.expiresAt, now),
      );
    case "expired":
      return or(
        eq(workspaceInvitations.status, "expired"),
        and(
          eq(workspaceInvitations.status, "pending"),
          lte(workspaceInvitations.expiresAt, now),
        ),
      );
    default:
      return eq(workspaceInvitations.status, status);
  }
};

export const listInvitationsService = async (
  userId: string,
  workspaceId: string,
  { status, ...page }: InvitationListQuery,
) => {
  await getAccessWith(workspaceId, userId, "invitations:manage");
  const where = and(
    eq(workspaceInvitations.workspaceId, workspaceId),
    statusFilter(status, new Date()),
  );
  const [rows, total] = await Promise.all([
    db
      .select()
      .from(workspaceInvitations)
      .where(where)
      .orderBy(desc(workspaceInvitations.invitedAt), asc(workspaceInvitations.id))
      .limit(page.limit)
      .offset(pageOffset(page)),
    db.$count(workspaceInvitations, where),
  ]);
  return {
    invitations: rows.map(toInvitation),
    pagination: pageMeta(page, total),
  };
};

const loadInviter = (userId: string) =>
  db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { name: true, email: true, timezone: true },
  });

export const sendInvitationsService = async (
  userId: string,
  workspaceId: string,
  { emails, role, message }: InviteInput,
) => {
  const { workspace, membership } = await getAccessWith(
    workspaceId,
    userId,
    "invitations:manage",
  );
  assertCanManageRole(membership.role, role);
  if (workspace.kind === "personal") {
    throw new HttpError(
      400,
      "On ne peut pas inviter de membres dans l'espace personnel.",
    );
  }

  const inviter = await loadInviter(userId);
  if (!inviter) throw new HttpError(401, "Session invalide ou expirée");

  const now = new Date();
  const [members, pending] = await Promise.all([
    db
      .select({ email: users.email })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          inArray(users.email, emails),
        ),
      ),
    db
      .select({ email: workspaceInvitations.email })
      .from(workspaceInvitations)
      .where(
        and(
          eq(workspaceInvitations.workspaceId, workspaceId),
          inArray(workspaceInvitations.email, emails),
          eq(workspaceInvitations.status, "pending"),
          gt(workspaceInvitations.expiresAt, now),
        ),
      ),
  ]);

  const memberEmails = new Set(members.map((m) => m.email));
  const invitedEmails = new Set(pending.map((p) => p.email));
  const errors: ErrorDetail[] = emails.flatMap((email, index) => {
    const field = `emails.${index}`;
    if (email === inviter.email) {
      return [
        {
          source: "body",
          field,
          message: "Vous ne pouvez pas vous inviter vous-même",
        },
      ];
    }
    if (memberEmails.has(email)) {
      return [{ source: "body", field, message: "Déjà membre" }];
    }
    if (invitedEmails.has(email)) {
      return [{ source: "body", field, message: "Déjà invité·e" }];
    }
    return [];
  });
  if (errors.length > 0) {
    throw new HttpError(
      422,
      "Certaines adresses ne peuvent pas être invitées",
      errors,
    );
  }

  const expiresAt = invitationExpiry(now);
  const tokens = new Map(emails.map((email) => [email, generateToken()]));

  const created = await db.transaction(async (tx) => {
    await tx
      .update(workspaceInvitations)
      .set({ status: "expired", respondedAt: now })
      .where(
        and(
          eq(workspaceInvitations.workspaceId, workspaceId),
          inArray(workspaceInvitations.email, emails),
          eq(workspaceInvitations.status, "pending"),
          lte(workspaceInvitations.expiresAt, now),
        ),
      );
    return tx
      .insert(workspaceInvitations)
      .values(
        emails.map((email) => ({
          workspaceId,
          email,
          role,
          message: message ?? null,
          tokenHash: hashToken(tokens.get(email) as string),
          invitedById: userId,
          invitedAt: now,
          expiresAt,
        })),
      )
      .returning();
  });

  await Promise.all(
    created.map((invitation) =>
      sendInvitationEmail({
        email: invitation.email,
        token: tokens.get(invitation.email) as string,
        workspaceName: workspace.name,
        inviterName: inviter.name ?? inviter.email,
        role: invitation.role,
        expiresAt: invitation.expiresAt,
      }).catch((err) => {
        logger.error({ err }, "Failed to send workspace invitation email");
      }),
    ),
  );
  notifySafely(() => notifyInvitations(created, workspace, userId));

  return created.map(toInvitation);
};

const findWorkspaceInvitation = async (
  workspaceId: string,
  invitationId: string,
) => {
  const invitation = await db.query.workspaceInvitations.findFirst({
    where: invitationWhere(workspaceId, invitationId),
  });
  if (!invitation) throw new HttpError(404, INVITATION_NOT_FOUND);
  return invitation;
};

export const resendInvitationService = async (
  userId: string,
  workspaceId: string,
  invitationId: string,
) => {
  const { workspace, membership } = await getAccessWith(
    workspaceId,
    userId,
    "invitations:manage",
  );
  const pending = await findWorkspaceInvitation(workspaceId, invitationId);
  assertCanManageRole(membership.role, pending.role);
  assertUnanswered(pending);

  const token = generateToken();
  const now = new Date();
  const [invitation] = await db
    .update(workspaceInvitations)
    .set({
      tokenHash: hashToken(token),
      invitedAt: now,
      expiresAt: invitationExpiry(now),
    })
    .where(
      and(
        invitationWhere(workspaceId, invitationId),
        eq(workspaceInvitations.status, "pending"),
      ),
    )
    .returning();
  if (!invitation) throw new HttpError(409, CHANGED);

  const inviter = await loadInviter(userId);
  await sendInvitationEmail({
    email: invitation.email,
    token,
    workspaceName: workspace.name,
    inviterName: inviter?.name ?? inviter?.email ?? null,
    role: invitation.role,
    expiresAt: invitation.expiresAt,
  }).catch((err) => {
    logger.error({ err }, "Failed to resend workspace invitation email");
  });

  return toInvitation(invitation);
};

export const revokeInvitationService = async (
  userId: string,
  workspaceId: string,
  invitationId: string,
) => {
  const { membership } = await getAccessWith(
    workspaceId,
    userId,
    "invitations:manage",
  );
  const pending = await findWorkspaceInvitation(workspaceId, invitationId);
  assertCanManageRole(membership.role, pending.role);
  assertUnanswered(pending);

  const [invitation] = await db
    .update(workspaceInvitations)
    .set({ status: "revoked", respondedAt: new Date() })
    .where(
      and(
        invitationWhere(workspaceId, invitationId),
        eq(workspaceInvitations.status, "pending"),
      ),
    )
    .returning();
  if (!invitation) throw new HttpError(409, CHANGED);
  notifySafely(() => removeInvitationNotifications(invitation.id));
  return toInvitation(invitation);
};

const selectReceived = () =>
  db
    .select({
      invitation: workspaceInvitations,
      workspace: workspaces,
      inviterName: users.name,
    })
    .from(workspaceInvitations)
    .innerJoin(workspaces, eq(workspaces.id, workspaceInvitations.workspaceId))
    .leftJoin(users, eq(users.id, workspaceInvitations.invitedById));

type ReceivedRow = Awaited<ReturnType<typeof selectReceived>>[number];

const findReceived = async (where: SQL | undefined) => {
  const [row] = await selectReceived().where(where);
  if (!row) throw new HttpError(404, INVITATION_NOT_FOUND);
  return row;
};

const findByToken = (token: string) =>
  findReceived(eq(workspaceInvitations.tokenHash, hashToken(token)));

const findForEmail = (invitationId: string, email: string) =>
  findReceived(
    and(
      eq(workspaceInvitations.id, invitationId),
      eq(workspaceInvitations.email, email),
    ),
  );

const loadInvitee = async (userId: string) => {
  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { email: true, emailVerified: true },
  });
  if (!user) throw new HttpError(401, "Session invalide ou expirée");
  return user;
};

const respond = async (
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  invitation: WorkspaceInvitation,
  status: "accepted" | "declined",
) => {
  const now = new Date();
  const [updated] = await tx
    .update(workspaceInvitations)
    .set({ status, respondedAt: now })
    .where(
      and(
        eq(workspaceInvitations.id, invitation.id),
        eq(workspaceInvitations.status, "pending"),
        gt(workspaceInvitations.expiresAt, now),
      ),
    )
    .returning();
  if (!updated) throw new HttpError(409, CHANGED);
  return updated;
};

const accept = async (userId: string, { invitation, workspace }: ReceivedRow) => {
  assertPending(invitation);

  const user = await loadInvitee(userId);
  if (user.email !== invitation.email) {
    throw new HttpError(
      403,
      "Cette invitation est destinée à une autre adresse email.",
    );
  }
  if (!user.emailVerified) {
    throw new HttpError(
      403,
      "Vérifiez votre adresse email avant de rejoindre l'espace.",
    );
  }

  await db.transaction(async (tx) => {
    await respond(tx, invitation, "accepted");
    await tx
      .insert(workspaceMembers)
      .values({ workspaceId: workspace.id, userId, role: invitation.role })
      .onConflictDoNothing();
  });
  notifySafely(async () => {
    await updateInvitationNotifications(invitation.id, "accepted");
    await notifyMemberJoined(workspace.id, userId, invitation.role);
  });

  return getWorkspaceService(userId, workspace.id);
};

const decline = async ({ invitation, workspace, inviterName }: ReceivedRow) => {
  assertPending(invitation);
  const updated = await db.transaction((tx) =>
    respond(tx, invitation, "declined"),
  );
  notifySafely(() => updateInvitationNotifications(invitation.id, "declined"));
  return toReceivedInvitation(updated, workspace, inviterName);
};

export const previewInvitationService = async (token: string) => {
  const { invitation, workspace, inviterName } = await findByToken(token);
  return toReceivedInvitation(invitation, workspace, inviterName);
};

export const acceptInvitationService = async (userId: string, token: string) =>
  accept(userId, await findByToken(token));

export const declineInvitationService = async (token: string) =>
  decline(await findByToken(token));

export const listReceivedInvitationsService = async (
  userId: string,
  page: PaginationQuery,
) => {
  const user = await loadInvitee(userId);
  const where = and(
    eq(workspaceInvitations.email, user.email),
    eq(workspaceInvitations.status, "pending"),
    gt(workspaceInvitations.expiresAt, new Date()),
  );
  const [rows, total] = await Promise.all([
    selectReceived()
      .where(where)
      .orderBy(desc(workspaceInvitations.invitedAt), asc(workspaceInvitations.id))
      .limit(page.limit)
      .offset(pageOffset(page)),
    db.$count(workspaceInvitations, where),
  ]);
  return {
    invitations: rows.map((r) =>
      toReceivedInvitation(r.invitation, r.workspace, r.inviterName),
    ),
    pagination: pageMeta(page, total),
  };
};

export const acceptReceivedInvitationService = async (
  userId: string,
  invitationId: string,
) => {
  const user = await loadInvitee(userId);
  return accept(userId, await findForEmail(invitationId, user.email));
};

export const declineReceivedInvitationService = async (
  userId: string,
  invitationId: string,
) => {
  const user = await loadInvitee(userId);
  return decline(await findForEmail(invitationId, user.email));
};
