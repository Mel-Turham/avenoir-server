import { env } from "@/config/env";
import { resend } from "@/lib/resend";
import { escapeHTML } from "./render";

const APP_URL = `${env.CORS_ORIGINS}/dashboard`;
export const sendWelcomeEmail = async (email: string, name: string | null) => {
  const { error } = await resend.emails.send({
    from: env.EMAIL_FROM,
    to: email,
    subject: "Bienvenue chez Avenoir",
    template: {
      id: env.RESEND_TEMPLATE_WELCOME_EMAIL ?? "welcome-email",
      variables: {
        GREETING: name
          ? `Bonjour ${escapeHTML(name)} !`
          : `Bonjour ${escapeHTML(email)} !`,
        APP_URL,
      },
    },
  });

  if (error) throw new Error(error.message);
};
