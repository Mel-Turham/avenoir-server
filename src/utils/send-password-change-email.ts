import { logger } from "@/lib/logger";

export const sendPasswordChangeEmail = async (email: string) => {
  logger.info({ email }, "Sending password change email");
};
