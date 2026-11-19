import { z } from "zod";

export const MAX_NOTIFICATIONS_PAGE = 100;
export const MAX_PUSH_SUBSCRIPTIONS = 10;

export const notificationParamsSchema = z.strictObject({
  notificationId: z.uuid("Notification introuvable."),
});
export type NotificationParams = z.infer<typeof notificationParamsSchema>;

export const notificationListQuerySchema = z.strictObject({
  filter: z.enum(["all", "unread", "archived"]).default("all"),
  workspaceId: z.uuid("Espace introuvable.").optional(),
  before: z.uuid("Curseur invalide.").optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_NOTIFICATIONS_PAGE, `${MAX_NOTIFICATIONS_PAGE} notifications maximum.`)
    .default(50),
});
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

export const updateNotificationSchema = z
  .strictObject({
    read: z.boolean(),
    archived: z.boolean(),
  })
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Aucun champ à mettre à jour.",
  });
export type UpdateNotificationInput = z.infer<typeof updateNotificationSchema>;

export const readAllSchema = z.strictObject({
  workspaceId: z.uuid("Espace introuvable.").optional(),
});
export type ReadAllInput = z.infer<typeof readAllSchema>;

const base64Url = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+={0,2}$/, "Clé invalide.");

export const pushSubscriptionSchema = z.strictObject({
  endpoint: z.url({ protocol: /^https$/, message: "Endpoint invalide." }).max(2048),
  expirationTime: z.number().int().positive().nullable().optional(),
  keys: z.strictObject({
    p256dh: base64Url(255),
    auth: base64Url(255),
  }),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

export const pushUnsubscribeSchema = z.strictObject({
  endpoint: z.url({ protocol: /^https$/, message: "Endpoint invalide." }).max(2048),
});
export type PushUnsubscribeInput = z.infer<typeof pushUnsubscribeSchema>;
