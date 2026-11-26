import { z } from "zod";
import { paginationQuerySchema } from "@/lib/pagination";
import { departmentEnum, userColorEnum } from "@/models";
import { MAX_INVITES_PER_BATCH } from "@/modules/workspaces/workspaces.constant";

const name = z
  .string()
  .trim()
  .min(1, "Le nom est obligatoire.")
  .max(80, "Le nom ne doit pas dépasser 80 caractères.");
const color = z.enum(userColorEnum.enumValues);
const invitableRole = z.enum(["member", "admin"]);

export const workspaceParamsSchema = z.strictObject({
  workspaceId: z.uuid("Espace introuvable."),
});

export const memberParamsSchema = workspaceParamsSchema.extend({
  memberId: z.uuid("Membre introuvable."),
});

export const invitationParamsSchema = workspaceParamsSchema.extend({
  invitationId: z.uuid("Invitation introuvable."),
});

export const invitationTokenParamsSchema = z.strictObject({
  token: z.string().min(1).max(256),
});

export const createWorkspaceSchema = z.strictObject({
  name,
  color: color.default("blue"),
});
export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;

export const updateWorkspaceSchema = z
  .strictObject({ name, color })
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Aucun champ à mettre à jour.",
  });
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;

export const updateMemberSchema = z
  .strictObject({
    role: invitableRole,
    jobTitle: z
      .string()
      .trim()
      .max(100, "100 caractères maximum.")
      .nullable()
      .transform((value) => value || null),
    department: z.enum(departmentEnum.enumValues).nullable(),
  })
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Aucun champ à mettre à jour.",
  });
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

export const transferOwnershipSchema = z.strictObject({
  memberId: z.uuid("Membre introuvable."),
});
export type TransferOwnershipInput = z.infer<typeof transferOwnershipSchema>;

export const inviteSchema = z.strictObject({
  emails: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .max(254)
        .pipe(z.email("Adresse email invalide.")),
    )
    .min(1, "Ajoutez au moins une adresse email.")
    .max(
      MAX_INVITES_PER_BATCH,
      `${MAX_INVITES_PER_BATCH} invitations maximum à la fois.`,
    )
    .transform((emails) => [...new Set(emails)]),
  role: invitableRole,
  message: z
    .string()
    .trim()
    .max(500, "500 caractères maximum.")
    .optional()
    .transform((value) => value || undefined),
});
export type InviteInput = z.infer<typeof inviteSchema>;

export const invitationListQuerySchema = paginationQuerySchema.extend({
  status: z
    .enum(["pending", "expired", "accepted", "declined", "revoked", "all"])
    .optional(),
});
export type InvitationListQuery = z.infer<typeof invitationListQuerySchema>;
export type InvitationStatusFilter = NonNullable<
  z.infer<typeof invitationListQuerySchema>["status"]
>;

export const receivedInvitationParamsSchema = z.strictObject({
  invitationId: z.uuid("Invitation introuvable."),
});
