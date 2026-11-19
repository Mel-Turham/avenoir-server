import { appUrl, env } from "@/config/env";
import { resend } from "@/lib/resend";
import type { WorkspaceRole } from "@/models";
import { escapeHTML } from "@/modules/auth/emails/render";

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "Propriétaire",
  admin: "Admin",
  member: "Membre",
};

type InvitationEmail = {
  email: string;
  token: string;
  workspaceName: string;
  inviterName: string | null;
  role: WorkspaceRole;
  message: string | null;
  expiresAt: Date;
  timeZone?: string;
};

export const sendInvitationEmail = async ({
  email,
  token,
  workspaceName,
  inviterName,
  role,
  message,
  expiresAt,
  timeZone = "Europe/Paris",
}: InvitationEmail) => {
  const inviteUrl = `${appUrl}/invite?token=${encodeURIComponent(token)}`;
  const inviter = inviterName ? escapeHTML(inviterName) : "Un membre";

  const { error } = await resend.emails.send({
    from: env.EMAIL_FROM,
    to: email,
    subject: `${inviterName ?? "On"} vous invite à rejoindre ${workspaceName} sur Avenoir`,
    template: {
      id: env.RESEND_TEMPLATE_WORKSPACE_INVITATION,
      variables: {
        INVITER_NAME: inviter,
        WORKSPACE_NAME: escapeHTML(workspaceName),
        ROLE_LABEL: ROLE_LABELS[role],
        MESSAGE: message ? escapeHTML(message) : "",
        INVITE_URL: inviteUrl,
        EXPIRES_AT: new Intl.DateTimeFormat("fr-FR", {
          dateStyle: "long",
          timeZone,
        }).format(expiresAt),
      },
    },
  });
  if (error) throw new Error(error.message);
};
