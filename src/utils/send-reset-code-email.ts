import { logger } from "@/lib/logger";

export const sendResetCodeEmail = async (email: string, code: string) => {
  logger.info({ email, code }, "Sending reset code email");
};
