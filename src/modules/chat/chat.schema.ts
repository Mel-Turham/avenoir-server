import { z } from "zod";
import { userColorEnum } from "@/models";
import { workspaceParamsSchema } from "@/modules/workspaces/workspaces.schema";

export const MAX_GROUP_MEMBERS = 100;
export const MAX_BODY_LENGTH = 4000;
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;
export const MAX_MESSAGES_PAGE = 100;
export const DEFAULT_MESSAGES_PAGE = 50;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `${max} caractères maximum.`)
    .nullable()
    .transform((value) => value || null);

const httpUrl = (message: string) =>
  z
    .url({ protocol: /^https?$/, message })
    .max(2048, "URL trop longue.");

export const conversationParamsSchema = workspaceParamsSchema.extend({
  conversationId: z.uuid("Conversation introuvable."),
});
export type ConversationParams = z.infer<typeof conversationParamsSchema>;

export const messageParamsSchema = conversationParamsSchema.extend({
  messageId: z.uuid("Message introuvable."),
});
export type MessageParams = z.infer<typeof messageParamsSchema>;

const memberIds = z
  .array(z.uuid("Membre invalide."))
  .min(1, "Choisissez au moins un membre.")
  .max(MAX_GROUP_MEMBERS, `${MAX_GROUP_MEMBERS} membres maximum.`)
  .transform((ids) => [...new Set(ids)]);

export const createConversationSchema = z
  .strictObject({
    kind: z.enum(["direct", "group"]),
    memberIds,
    name: optionalText(80).optional(),
    description: optionalText(500).optional(),
    color: z.enum(userColorEnum.enumValues).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.kind === "group" && !data.name) {
      ctx.addIssue({ code: "custom", path: ["name"], message: "Donnez un nom au groupe." });
    }
    if (data.kind === "direct" && (data.name || data.description || data.color)) {
      ctx.addIssue({
        code: "custom",
        path: ["kind"],
        message: "Un message direct n'a ni nom, ni description, ni couleur.",
      });
    }
  });
export type CreateConversationInput = z.infer<typeof createConversationSchema>;

export const updateConversationSchema = z
  .strictObject({
    name: z.string().trim().min(1, "Donnez un nom au groupe.").max(80, "80 caractères maximum."),
    description: optionalText(500),
    color: z.enum(userColorEnum.enumValues),
  })
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Aucun champ à mettre à jour.",
  });
export type UpdateConversationInput = z.infer<typeof updateConversationSchema>;

export const conversationListQuerySchema = z.strictObject({
  kind: z.enum(["direct", "group"]).optional(),
});
export type ConversationListQuery = z.infer<typeof conversationListQuerySchema>;

export const messageListQuerySchema = z.strictObject({
  before: z.uuid("Curseur invalide.").optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_MESSAGES_PAGE, `${MAX_MESSAGES_PAGE} messages maximum.`)
    .default(DEFAULT_MESSAGES_PAGE),
});
export type MessageListQuery = z.infer<typeof messageListQuerySchema>;

export const attachmentListQuerySchema = z.strictObject({
  kind: z.enum(["image", "file", "audio", "link"]).optional(),
  before: z.uuid("Curseur invalide.").optional(),
  limit: z.coerce.number().int().min(1).max(MAX_MESSAGES_PAGE).default(DEFAULT_MESSAGES_PAGE),
});
export type AttachmentListQuery = z.infer<typeof attachmentListQuerySchema>;

const linkPreviewSchema = z.strictObject({
  siteName: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().max(1000).optional(),
  image: z.url({ protocol: /^https$/, message: "Image d'aperçu invalide." }).max(2048).optional(),
});

export const linkAttachmentSchema = z.strictObject({
  url: httpUrl("Lien invalide."),
  name: z.string().trim().min(1).max(255).optional(),
  preview: linkPreviewSchema.optional(),
});
export type LinkAttachmentInput = z.infer<typeof linkAttachmentSchema>;

const messageFields = {
  body: z.string().max(MAX_BODY_LENGTH, `${MAX_BODY_LENGTH} caractères maximum.`).default(""),
  attachmentIds: z
    .array(z.uuid("Pièce jointe invalide."))
    .max(MAX_ATTACHMENTS_PER_MESSAGE, `${MAX_ATTACHMENTS_PER_MESSAGE} pièces jointes maximum.`)
    .transform((ids) => [...new Set(ids)])
    .default([]),
  link: linkAttachmentSchema.optional(),
  clientId: z.string().trim().min(1).max(64).optional(),
};

const notEmpty = {
  check: (data: { body: string; attachmentIds: string[] }) =>
    data.body.length > 0 || data.attachmentIds.length > 0,
  issue: { message: "Le message est vide.", path: ["body"] },
};

export const sendMessageSchema = z
  .strictObject(messageFields)
  .transform((data) => ({ ...data, body: data.body.trim() }))
  .refine(notEmpty.check, notEmpty.issue);
export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export const uploadMetaSchema = z.strictObject({
  duration: z.coerce.number().min(0).max(3600).optional(),
  waveform: z
    .string()
    .max(2048)
    .optional()
    .transform((value, ctx) => {
      if (!value) return undefined;
      try {
        return z.array(z.number().min(0).max(1)).max(128).parse(JSON.parse(value));
      } catch {
        ctx.addIssue({ code: "custom", message: "Forme d'onde invalide." });
        return z.NEVER;
      }
    }),
});
export type UploadMetaInput = z.infer<typeof uploadMetaSchema>;

export const pinSchema = z.strictObject({ pinned: z.boolean() });
export type PinInput = z.infer<typeof pinSchema>;

export const socketConversationSchema = z.strictObject({
  conversationId: z.uuid("Conversation introuvable."),
});

export const conversationMemberParamsSchema = conversationParamsSchema.extend({
  memberId: z.uuid("Membre introuvable."),
});
export type ConversationMemberParams = z.infer<typeof conversationMemberParamsSchema>;

export const addMembersSchema = z.strictObject({ memberIds });
export type AddMembersInput = z.infer<typeof addMembersSchema>;

export const socketWorkspaceSchema = z.strictObject({
  workspaceId: z.uuid("Espace introuvable."),
});

export const socketSendMessageSchema = z
  .strictObject({ conversationId: z.uuid("Conversation introuvable."), ...messageFields })
  .transform((data) => ({ ...data, body: data.body.trim() }))
  .refine(notEmpty.check, notEmpty.issue);

export const socketDeleteMessageSchema = z.strictObject({
  conversationId: z.uuid("Conversation introuvable."),
  messageId: z.uuid("Message introuvable."),
});

export const socketRefreshSchema = z.strictObject({
  token: z.string().min(1).max(4096),
});
