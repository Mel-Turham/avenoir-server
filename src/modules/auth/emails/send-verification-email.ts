import { env } from "@/config/env";
import { resend } from "@/lib/resend";
import { escapeHTML } from "./render";

const VERIFICATION_URL = `${env.CORS_ORIGINS}/verify-email`;

export const sendVerificationEmail = async (
  email: string,
  token: string,
  name: string | null,
) => {
  const verificationUrl = `${VERIFICATION_URL}?token=${token}`;
  const { error } = await resend.emails.send({
    from: env.EMAIL_FROM,
    to: email,
    subject: "Confirmez votre adresse email",
    template: {
      id: env.RESEND_TEMPLATE_VERIFY_EMAIL ?? "verify-email",
      variables: {
        GREETING: name
          ? `Bonjour ${escapeHTML(name)} !`
          : `Bonjour ${escapeHTML(email)} !`,
        VERIFY_URL: verificationUrl,
      },
    },
  });
  if (error) throw new Error(error.message);
};
