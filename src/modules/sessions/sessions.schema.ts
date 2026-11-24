import { z } from "zod";

export const sessionParamsSchema = z.strictObject({
  sessionId: z.uuid("Session introuvable."),
});
export type SessionParams = z.infer<typeof sessionParamsSchema>;
