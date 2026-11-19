import { appUrl, env } from "@/config/env";
import { resend } from "@/lib/resend";
import type { WorkspaceRole } from "@/models";
import { escapeHTML } from "@/modules/auth/emails/render";

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "Propriétaire",
  admin: "Admin",
  member: "Membre",
};

const DAY_MS = 24 * 60 * 60 * 1000;

export const invitationUrl = (token: string) =>
  `${appUrl}/invitations/accept?token=${encodeURIComponent(token)}`;

export const expiresIn = (expiresAt: Date, now = new Date()) => {
  const days = Math.max(1, Math.ceil((expiresAt.getTime() - now.getTime()) / DAY_MS));
  return `${days} jour${days > 1 ? "s" : ""}`;
};

type InvitationEmail = {
  email: string;
  token: string;
  workspaceName: string;
  inviterName: string | null;
  role: WorkspaceRole;
  expiresAt: Date;
};

export const sendInvitationEmail = async ({
  email,
  token,
  workspaceName,
  inviterName,
  role,
  expiresAt,
}: InvitationEmail) => {
  const inviter = inviterName ?? "Un membre";

  const { error } = await resend.emails.send({
    from: env.EMAIL_FROM,
    to: email,
    subject: `${inviter} vous invite à rejoindre ${workspaceName} sur Avenoir`,
    template: {
      id: env.RESEND_TEMPLATE_WORKSPACE_INVITATION,
      variables: {
        INVITER_NAME: escapeHTML(inviter),
        WORKSPACE_NAME: escapeHTML(workspaceName),
        ROLE: ROLE_LABELS[role],
        INVITE_URL: invitationUrl(token),
        EXPIRES_IN: expiresIn(expiresAt),
      },
    },
  });
  if (error) throw new Error(error.message);
};
