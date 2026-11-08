import { env } from "@/config/env";
import { logger } from "@/lib/logger";

export const sendVerificationEmail = async (email: string, token: string) => {
  const verificationUrl = `${env.CORS_ORIGINS}/verify-email?token=${token}`;
  const message = `Veuillez cliquer sur le lien suivant pour vérifier votre email ${email}: ${verificationUrl}`;
  logger.info(message);
};
