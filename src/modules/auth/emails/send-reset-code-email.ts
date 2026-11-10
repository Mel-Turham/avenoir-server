import { env } from "@/config/env";
import { resend } from "@/lib/resend";
import { escapeHTML } from "./render";
export const sendResetCodeEmail = async (
  email: string,
  code: string,
  name: string | null,
) => {
  const { error } = await resend.emails.send({
    from: env.EMAIL_FROM,
    to: email,
    subject: "Votre code de réinitialisation",
    template: {
      id: env.RESEND_TEMPLATE_RESET_CODE_EMAIL ?? "reset-code",
      variables: {
        GREETING: name
          ? `Bonjour ${escapeHTML(name)} !`
          : `Bonjour ${escapeHTML(email)} !`,
        CODE: code,
      },
    },
  });
  if (error) throw new Error(error.message);
};
