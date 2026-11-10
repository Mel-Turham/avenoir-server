import { env } from "@/config/env";
import { resend } from "@/lib/resend";
import { escapeHTML } from "./render";

export const sendPasswordChangeEmail = async (
  email: string,
  name: string | null,
  changedAt: Date,
  timeZone?: string,
) => {
  const { error } = await resend.emails.send({
    from: env.EMAIL_FROM,
    to: email,
    subject: "Votre mot de passe a été modifié",
    template: {
      id: env.RESEND_TEMPLATE_PASSWORD_CHANGE_EMAIL ?? "password-changed",
      variables: {
        GREETING: name
          ? `Bonjour ${escapeHTML(name)} !`
          : `Bonjour ${escapeHTML(email)} !`,
        CHANGED_AT: formatDate(changedAt, timeZone),
        ASSISTANT: `${env.CORS_ORIGINS}/assistant`,
      },
    },
  });
  if (error) throw new Error(error.message);
};

export const formatDate = (date: Date, timeZone: string = "UTC"): string => {
  return new Intl.DateTimeFormat("fr-FR", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
    timeZoneName: "longOffset",
  })
    .format(date)
    .replace("GMT", "UTC");
};
