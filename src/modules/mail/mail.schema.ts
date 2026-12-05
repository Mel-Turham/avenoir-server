import { z } from "zod";
import { isValidHostname } from "@/lib/network-guard";
import { ALLOWED_IMAP, ALLOWED_SMTP, type MailSecurity } from "@/modules/mail/mail.servers";

export const MAX_RECIPIENTS = 100;
export const MAX_MAIL_ACCOUNTS = 5;
export const MAX_BODY_LENGTH = 200_000;

export const WELL_KNOWN_FOLDERS = ["inbox", "drafts", "sentitems", "deleteditems", "junkemail", "archive"] as const;

const remoteId = (label: string) =>
  z
    .string()
    .min(1, `${label} introuvable.`)
    .max(1024, `${label} introuvable.`)
    .regex(/^[A-Za-z0-9+/=_-]+$/, `${label} introuvable.`);

export const folderRefSchema = z.union([z.enum(WELL_KNOWN_FOLDERS), remoteId("Dossier")]);

const accountId = z.uuid("Compte mail introuvable.");

export const accountParamsSchema = z.strictObject({ accountId });
export type AccountParams = z.infer<typeof accountParamsSchema>;

export const messageParamsSchema = z.strictObject({
  accountId,
  messageId: remoteId("Mail"),
});
export type MessageParams = z.infer<typeof messageParamsSchema>;

export const attachmentParamsSchema = z.strictObject({
  accountId,
  messageId: remoteId("Mail"),
  attachmentId: remoteId("Pièce jointe"),
});
export type AttachmentParams = z.infer<typeof attachmentParamsSchema>;

export const foldersQuerySchema = z.strictObject({
  parentId: folderRefSchema.optional(),
});
export type FoldersQuery = z.infer<typeof foldersQuerySchema>;

export const listMessagesQuerySchema = z
  .strictObject({
    folder: folderRefSchema.default("inbox"),
    search: z.string().trim().min(1).max(200).optional(),
    unread: z.stringbool().optional(),
    limit: z.coerce.number().int().min(1).max(50).default(25),
    cursor: z.string().max(4096).optional(),
  })
  .refine((q) => !(q.search && q.unread), {
    message: "La recherche ne peut pas être combinée au filtre « non lus ».",
    path: ["unread"],
  });
export type ListMessagesQuery = z.infer<typeof listMessagesQuerySchema>;

export const messageQuerySchema = z.strictObject({
  images: z.stringbool().default(false),
});
export type MessageQuery = z.infer<typeof messageQuerySchema>;

const senderEmail = z.email("Adresse e-mail invalide.").max(320, "Adresse e-mail invalide.");

export const trustSenderSchema = z.strictObject({ email: senderEmail });
export type TrustSenderInput = z.infer<typeof trustSenderSchema>;

export const trustedSenderParamsSchema = z.strictObject({ email: senderEmail });
export type TrustedSenderParams = z.infer<typeof trustedSenderParamsSchema>;

export const updateMessageSchema = z
  .strictObject({
    isRead: z.boolean().optional(),
    flagged: z.boolean().optional(),
    folderId: folderRefSchema.optional(),
  })
  .refine((b) => b.isRead !== undefined || b.flagged !== undefined || b.folderId !== undefined, {
    message: "Aucune modification demandée.",
  });
export type UpdateMessageInput = z.infer<typeof updateMessageSchema>;

export const deleteMessageQuerySchema = z.strictObject({
  permanent: z.stringbool().default(false),
});
export type DeleteMessageQuery = z.infer<typeof deleteMessageQuerySchema>;

const recipientSchema = z.strictObject({
  email: z.email("Adresse email invalide.").max(254),
  name: z.string().trim().max(120).optional(),
});
export type RecipientInput = z.infer<typeof recipientSchema>;

const recipients = z.array(recipientSchema).max(MAX_RECIPIENTS, `${MAX_RECIPIENTS} destinataires maximum.`);

const bodyFields = {
  body: z.string().max(MAX_BODY_LENGTH, "Le message est trop long.").default(""),
  bodyType: z.enum(["html", "text"]).default("html"),
};

const totalRecipients = (input: { to?: RecipientInput[]; cc?: RecipientInput[]; bcc?: RecipientInput[] }) =>
  (input.to?.length ?? 0) + (input.cc?.length ?? 0) + (input.bcc?.length ?? 0);

export const sendMessageSchema = z
  .strictObject({
    to: recipients.default([]),
    cc: recipients.default([]),
    bcc: recipients.default([]),
    subject: z.string().trim().max(255, "Objet trop long.").default(""),
    importance: z.enum(["low", "normal", "high"]).default("normal"),
    ...bodyFields,
  })
  .refine((m) => totalRecipients(m) > 0, { message: "Ajoutez au moins un destinataire.", path: ["to"] })
  .refine((m) => totalRecipients(m) <= MAX_RECIPIENTS, {
    message: `${MAX_RECIPIENTS} destinataires maximum.`,
    path: ["to"],
  });
export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export const replyMessageSchema = z
  .strictObject({
    replyAll: z.boolean().default(false),
    cc: recipients.default([]),
    bcc: recipients.default([]),
    ...bodyFields,
  })
  .refine((m) => totalRecipients(m) <= MAX_RECIPIENTS, {
    message: `${MAX_RECIPIENTS} destinataires maximum.`,
    path: ["cc"],
  });
export type ReplyMessageInput = z.infer<typeof replyMessageSchema>;

export const forwardMessageSchema = z
  .strictObject({
    to: recipients.min(1, "Ajoutez au moins un destinataire."),
    cc: recipients.default([]),
    bcc: recipients.default([]),
    ...bodyFields,
  })
  .refine((m) => totalRecipients(m) <= MAX_RECIPIENTS, {
    message: `${MAX_RECIPIENTS} destinataires maximum.`,
    path: ["to"],
  });
export type ForwardMessageInput = z.infer<typeof forwardMessageSchema>;

export const cursorSchema = z.strictObject({
  k: z.enum(["skip", "skiptoken"]),
  v: z.string().min(1).max(2048),
});
export type Cursor = z.infer<typeof cursorSchema>;

export const discoverSchema = z.strictObject({
  email: z.email("Adresse email invalide.").max(254),
});
export type DiscoverInput = z.infer<typeof discoverSchema>;

const serverSchema = (allowed: Record<number, MailSecurity>, label: string) =>
  z
    .strictObject({
      host: z
        .string()
        .trim()
        .toLowerCase()
        .max(253)
        .refine(isValidHostname, `Serveur ${label} invalide.`),
      port: z.number().int(),
      security: z.enum(["tls", "starttls"]),
    })
    .refine((server) => allowed[server.port] === server.security, {
      message: `Port ou chiffrement ${label} non autorisé.`,
      path: ["port"],
    });

const passwordSchema = z.string().min(1, "Mot de passe requis.").max(512);
const usernameSchema = z.string().trim().min(1).max(254);

export const createAccountSchema = z.strictObject({
  email: z.email("Adresse email invalide.").max(254),
  displayName: z.string().trim().min(1).max(120).optional(),
  username: usernameSchema.optional(),
  password: passwordSchema,
  imap: serverSchema(ALLOWED_IMAP, "IMAP"),
  smtp: serverSchema(ALLOWED_SMTP, "SMTP"),
});
export type CreateAccountInput = z.infer<typeof createAccountSchema>;

export const updateAccountSchema = z.strictObject({
  displayName: z.string().trim().min(1).max(120).nullable().optional(),
  username: usernameSchema.optional(),
  password: passwordSchema.optional(),
  imap: serverSchema(ALLOWED_IMAP, "IMAP").optional(),
  smtp: serverSchema(ALLOWED_SMTP, "SMTP").optional(),
});
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;

export const unifiedInboxQuerySchema = z.strictObject({
  unread: z.stringbool().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
  cursor: z.string().max(12_000).optional(),
});
export type UnifiedInboxQuery = z.infer<typeof unifiedInboxQuerySchema>;

export const unifiedCursorSchema = z.record(
  z.uuid(),
  z.strictObject({
    c: z.string().max(4096).nullable(),
    s: z.int().min(0).max(50),
  }),
);
export type UnifiedCursor = z.infer<typeof unifiedCursorSchema>;
