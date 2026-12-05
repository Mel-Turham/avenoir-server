import { z } from "zod";
import {
  accentColorEnum,
  attachmentKindEnum,
  calendarViewEnum,
  conversationKindEnum,
  departmentEnum,
  eventStatusEnum,
  integrationStatusEnum,
  invitationStatusEnum,
  mailProviderEnum,
  taskColumnIconEnum,
  taskPriorityEnum,
  timeFormatEnum,
  userColorEnum,
  userStatusEnum,
  workspaceKindEnum,
  workspaceRoleEnum,
} from "@/models";
import { PERMISSIONS } from "@/lib/permissions";
import { MAIL_BRANDS } from "@/modules/mail/mail.brands";

const color = z.enum(userColorEnum.enumValues);
const dateTime = z.iso.datetime();
const workHours = z
  .tuple([z.int().min(0).max(24), z.int().min(0).max(24)])
  .describe("[heure de début, heure de fin]");
const invitedRole = z.enum(["member", "admin"]);

export const userSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  emailVerified: z.boolean(),
  name: z.string().nullable(),
  username: z.string().nullable(),
  userAvatar: z.url().nullable(),
  initials: z.string(),
  phone: z.string().nullable(),
  location: z.string().nullable(),
  color,
  status: z.enum(userStatusEnum.enumValues),
  workHours,
  timezone: z.string(),
  hasPassword: z.boolean(),
  hasGoogle: z.boolean(),
  createdAt: dateTime,
  updatedAt: dateTime,
});

export const signUpUserSchema = userSchema.pick({
  id: true,
  email: true,
  emailVerified: true,
  name: true,
  username: true,
  userAvatar: true,
  color: true,
  createdAt: true,
  updatedAt: true,
});

export const settingsSchema = z.object({
  accentColor: z.enum(accentColorEnum.enumValues),
  weekStartsOn: z.union([z.literal(0), z.literal(1)]),
  weekendDays: z.array(z.int().min(0).max(6)),
  defaultView: z.enum(calendarViewEnum.enumValues),
  dayStartHour: z.int().min(0).max(23),
  defaultEventMinutes: z.int().min(5).max(1440),
  timeFormat: z.enum(timeFormatEnum.enumValues),
  showWeekends: z.boolean(),
  notifyEmail: z.boolean(),
  notifyPush: z.boolean(),
  reminderMinutes: z.int().min(0).max(10080),
});

export const workspaceSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  color,
  image: z
    .url()
    .nullable()
    .describe("Image de l'espace. `null` : le front affiche la couleur."),
  kind: z.enum(workspaceKindEnum.enumValues),
  myRole: z.enum(workspaceRoleEnum.enumValues),
  permissions: z
    .array(z.enum(PERMISSIONS))
    .describe("Actions autorisées pour l'utilisateur connecté dans cet espace, selon `myRole`."),
  memberCount: z.int(),
  createdAt: dateTime,
  updatedAt: dateTime,
});

export const memberSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.email(),
  phone: z.string().nullable(),
  role: z.string().nullable().describe("Poste dans cet espace"),
  department: z.enum(departmentEnum.enumValues).nullable(),
  location: z.string().nullable(),
  initials: z.string(),
  color,
  status: z.enum(userStatusEnum.enumValues),
  workHours,
  userAvatar: z.url().nullable(),
});

export const membershipSchema = z.object({
  memberId: z.uuid(),
  role: z.enum(workspaceRoleEnum.enumValues),
  joinedAt: dateTime,
});

const invitationStatus = z
  .enum(invitationStatusEnum.enumValues)
  .describe("Une invitation `pending` dont la date est passée est renvoyée en `expired`.");

export const invitationSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  role: invitedRole,
  message: z.string().optional(),
  status: invitationStatus,
  invitedById: z.uuid().nullable(),
  invitedAt: dateTime,
  expiresAt: dateTime,
  respondedAt: dateTime
    .nullable()
    .describe("Date d'acceptation, de refus, de révocation ou d'expiration"),
});

export const receivedInvitationSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  role: invitedRole,
  message: z.string().optional(),
  status: invitationStatus,
  invitedAt: dateTime,
  expiresAt: dateTime,
  respondedAt: dateTime.nullable(),
  workspace: workspaceSchema.pick({ id: true, name: true, color: true, image: true }),
  invitedBy: z.string().nullable().describe("Nom de la personne qui invite"),
});

export const errorSchema = z.object({
  status: z.literal("error"),
  message: z.string(),
  errors: z
    .array(
      z.object({
        source: z.enum(["body", "params", "query"]),
        field: z.string(),
        message: z.string(),
      }),
    )
    .optional()
    .describe("Détail par champ (erreurs 422)"),
});

export const paginationSchema = z.object({
  page: z.int().min(1),
  limit: z.int().min(1).max(100),
  total: z.int().min(0),
  totalPages: z.int().min(0),
});

export const taskColumnSchema = z.object({
  id: z.string().describe("Slug du nom, unique dans l'espace (ex. `in_progress`)"),
  label: z.string(),
  color,
  icon: z.enum(taskColumnIconEnum.enumValues),
});

export const categorySchema = z.object({
  id: z.string().describe("Unique dans l'espace (ex. `cat-meeting`)"),
  name: z.string(),
  color,
  description: z.string().optional(),
});

export const taskSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  description: z.string().optional(),
  status: z.string().describe("`id` du board de la tâche"),
  priority: z.enum(taskPriorityEnum.enumValues),
  completed: z
    .boolean()
    .describe("Indépendant du board : une tâche terminée reste où elle est"),
  dueDate: z.iso.date().optional(),
  dueTime: z.string().optional().describe("HH:MM, uniquement avec `dueDate`"),
  categoryId: z.string(),
  assigneeId: z.uuid().optional(),
  createdById: z.uuid().nullable(),
  createdAt: dateTime,
  updatedAt: dateTime,
});

export const eventSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  description: z.string().optional(),
  location: z.string().optional(),
  start: dateTime,
  end: dateTime.describe("Pour un événement « toute la journée » : le dernier jour couvert"),
  allDay: z.boolean(),
  categoryId: z.string(),
  attendeeIds: z.array(z.uuid()).describe("Membres participants"),
  status: z.enum(eventStatusEnum.enumValues),
  createdById: z.uuid().nullable(),
  canEdit: z.boolean().describe("L'utilisateur connecté peut modifier ou supprimer l'événement"),
  createdAt: dateTime,
  updatedAt: dateTime,
});

export const memberStatsSchema = z.object({
  memberId: z.uuid(),
  status: z
    .enum(userStatusEnum.enumValues)
    .describe("`away` en congé, `busy` pendant un événement, sinon le statut du profil"),
  activity: z
    .string()
    .nullable()
    .describe("« En congé », ou le titre de l'événement en cours"),
  weekEvents: z.int().describe("Événements de la semaine (hors annulés)"),
  weekMinutes: z.int().describe("Minutes d'événements à heure fixe dans la semaine"),
  load: z.int().min(0).max(100).describe("Charge de la semaine en %, sur une base de 35 h"),
  openTasks: z.int().describe("Tâches assignées non terminées"),
  totalTasks: z.int().describe("Tâches assignées"),
  nextEvent: z
    .lazy(() => eventSchema)
    .nullable()
    .describe("Prochain événement à heure fixe"),
  dailyMinutes: z.array(z.int()).length(7).describe("Minutes par jour, alignées sur `week.days`"),
});

export const dashboardSchema = z.object({
  today: z.object({
    date: z.iso.date().describe("Aujourd'hui, dans le fuseau de l'utilisateur"),
    events: z
      .array(z.lazy(() => eventSchema))
      .describe("Mes événements du jour (hors annulés), « toute la journée » en premier"),
    remaining: z.int().describe("Événements du jour pas encore terminés (KPI « Aujourd'hui »)"),
    ongoingEventId: z.uuid().nullable().describe("Événement en cours"),
    nextEventId: z.uuid().nullable().describe("Prochain événement du jour"),
  }),
  week: z.object({
    start: dateTime,
    end: dateTime,
    days: z.array(z.iso.date()).length(7),
  }),
  me: z
    .lazy(() => memberStatsSchema)
    .nullable()
    .describe("Mes statistiques de la semaine (bloc « Votre semaine »)"),
  tasks: z.object({
    total: z.int(),
    open: z.int().describe("Tâches non terminées (KPI « Tâches ouvertes »)"),
    completed: z.int(),
    completion: z.int().min(0).max(100).describe("Part des tâches terminées, en % (KPI « Progression »)"),
    priority: z
      .array(z.lazy(() => taskSchema))
      .max(8)
      .describe("Les 8 premières tâches ouvertes, par priorité puis par échéance"),
  }),
  team: z.object({
    total: z.int(),
    available: z.int(),
    busy: z.int(),
    away: z.int(),
  }).describe("Disponibilité actuelle de l'équipe, selon le statut calculé"),
});

export const timezoneSchema = z.object({
  id: z.string().describe("Identifiant IANA, à envoyer dans `timezone` (ex. `Europe/Paris`)"),
  city: z.string().describe("Ville de référence (ex. `Paris`, `Buenos Aires`)"),
  region: z.string().nullable().describe("Continent ou océan IANA (ex. `Europe`), `null` pour `UTC`"),
  name: z.string().describe("Nom du fuseau en français (ex. « heure d’Europe centrale »)"),
  abbreviation: z.string().nullable().describe("Abréviation courante (ex. `CET`, `EST`), `null` si aucune n'est usuelle"),
  offset: z.int().describe("Décalage actuel avec UTC, en secondes (heure d'été comprise)"),
  offsetLabel: z.string().describe("Décalage actuel au format `±HH:MM`"),
  label: z.string().describe("Libellé prêt à afficher (ex. `(UTC+01:00) Paris`)"),
});

export const categoryStatsSchema = z.object({
  categoryId: z.string(),
  upcoming: z.int().describe("Événements pas encore terminés (hors annulés)"),
  weekEvents: z.int().describe("Événements de la semaine"),
  weekMinutes: z.int().describe("Minutes d'événements à heure fixe dans la semaine"),
  share: z.int().min(0).max(100).describe("Part du temps de la semaine, en %"),
  openTasks: z.int(),
  totalTasks: z.int(),
  nextEvent: z.lazy(() => eventSchema).nullable(),
  dailyMinutes: z.array(z.int()).length(7).describe("Minutes par jour, alignées sur `week.days`"),
  peopleIds: z.array(z.uuid()).describe("Membres participant aux événements de la semaine"),
});

export const sessionSchema = z.object({
  id: z.uuid(),
  current: z.boolean().describe("Session de l'appareil qui fait la requête"),
  device: z.object({
    type: z.enum(["desktop", "mobile", "tablet", "unknown"]),
    browser: z.string().nullable().describe("Navigateur et version majeure (ex. `Chrome 131`)"),
    os: z.string().nullable().describe("Système (ex. `Windows`, `iOS`)"),
    label: z.string().describe("Libellé prêt à afficher (ex. « Chrome sur Windows »)"),
  }),
  userAgent: z.string().nullable(),
  ip: z.string().nullable().describe("Adresse IP au dernier renouvellement"),
  location: z
    .object({
      city: z.string().nullable(),
      region: z.string().nullable(),
      country: z.string().nullable().describe("Code pays ISO 3166-1 alpha-2 (ex. `CM`)"),
    })
    .nullable()
    .describe("Emplacement approximatif déduit de l'adresse IP (base DB-IP Lite, consultée localement)"),
  signedInAt: dateTime.describe("Date de connexion sur cet appareil"),
  lastActiveAt: dateTime.describe("Dernier renouvellement du token, environ toutes les 15 min d'activité"),
  expiresAt: dateTime.describe("Fin de la session sans activité"),
});

export const attachmentSchema = z.object({
  id: z.uuid(),
  kind: z.enum(attachmentKindEnum.enumValues),
  name: z.string(),
  url: z.url().optional().describe("URL signée et temporaire pour les fichiers, URL du lien pour `link`"),
  size: z.int().optional().describe("Taille en octets"),
  mimeType: z.string().optional(),
  pages: z.int().optional().describe("Nombre de pages d'un PDF"),
  duration: z.number().optional().describe("Durée d'un audio, en secondes"),
  waveform: z.array(z.number().min(0).max(1)).optional().describe("Forme d'onde d'un audio"),
  preview: z
    .object({
      siteName: z.string(),
      title: z.string(),
      description: z.string().optional(),
      image: z.url().optional(),
    })
    .optional()
    .describe("Aperçu d'un lien"),
});

export const messageSchema = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  authorId: z.uuid().nullable().describe("`null` si l'auteur a supprimé son compte"),
  body: z.string(),
  sentAt: dateTime,
  attachments: z.array(attachmentSchema),
  readBy: z.array(z.uuid()).describe("Membres qui ont lu le message, auteur compris"),
});

export const conversationSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  kind: z.enum(conversationKindEnum.enumValues),
  name: z.string().optional().describe("Groupes uniquement"),
  description: z.string().optional(),
  color: color.optional(),
  image: z.url().optional(),
  memberIds: z.array(z.uuid()),
  pinned: z.boolean().describe("Épinglée par l'utilisateur connecté"),
  createdById: z.uuid().nullable(),
  createdAt: dateTime,
  lastMessageAt: dateTime.nullable(),
  unreadCount: z.int(),
  lastMessage: messageSchema.nullable(),
  typingIds: z.array(z.uuid()).describe("Toujours vide en REST, alimenté par le temps réel"),
  recordingIds: z.array(z.uuid()).describe("Toujours vide en REST, alimenté par le temps réel"),
});

export const notificationSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  actorId: z.uuid().optional().describe("Personne à l'origine de la notification"),
  createdAt: dateTime,
  readAt: dateTime.nullable(),
  archivedAt: dateTime.nullable(),
  payload: z
    .object({
      kind: z.enum([
        "invitation",
        "member_joined",
        "task_reminder",
        "message",
        "task_assigned",
        "task_completed",
        "group_added",
      ]),
    })
    .loose()
    .describe("Contenu propre à chaque `kind` (tâche, conversation, invitation…)"),
});

export const calendarIntegrationSchema = z.object({
  available: z.boolean().describe("L'intégration est configurée sur le serveur"),
  connected: z.boolean(),
  accountEmail: z.email().optional(),
  status: z.enum(integrationStatusEnum.enumValues).optional(),
  lastSyncedAt: dateTime.nullable().optional(),
  lastError: z.string().nullable().optional(),
  syncing: z.boolean().optional(),
  exportCalendar: z
    .object({ name: z.string() })
    .nullable()
    .optional()
    .describe("Agenda « Avenoir » créé chez le fournisseur pour y exporter les événements"),
  connectedAt: dateTime.optional(),
  calendars: z
    .array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        color: z.string().nullable(),
        primary: z.boolean(),
        selected: z.boolean().describe("Ses événements sont importés dans Avenoir"),
      }),
    )
    .optional(),
});

const mailServerSchema = z.object({
  host: z.string(),
  port: z.int(),
  security: z.enum(["tls", "starttls"]),
});

const mailBrandKey = z
  .enum(MAIL_BRANDS)
  .describe("Fournisseur reconnu, pour afficher son logo ; `other` si inconnu");

export const mailAccountSchema = z.object({
  id: z.uuid(),
  provider: z.enum(mailProviderEnum.enumValues).describe("`outlook` : Microsoft Graph ; `gmail` : API Gmail ; `imap` : IMAP/SMTP"),
  email: z.email(),
  displayName: z.string().nullable(),
  status: z.enum(integrationStatusEnum.enumValues),
  lastError: z.string().nullable(),
  realtime: z
    .enum(["webhook", "polling", "idle"])
    .describe("Comment les nouveaux mails arrivent : instantané (`webhook`, `idle`) ou relève chaque minute (`polling`)"),
  brand: z.object({
    key: mailBrandKey,
    name: z.string().describe("Nom à afficher, par exemple « Gmail » ou « iCloud Mail »"),
    appPasswordUrl: z
      .url()
      .nullable()
      .describe("Page où créer un mot de passe d'application, à proposer quand le compte est `revoked`"),
  }),
  settings: z
    .object({ username: z.string(), imap: mailServerSchema, smtp: mailServerSchema })
    .nullable()
    .describe("Réglages de connexion des comptes `imap` (sans le mot de passe), `null` pour les autres"),
  connectedAt: dateTime,
});

const mailAddressSchema = z.object({
  name: z.string().nullable(),
  email: z.email(),
});

const mailImportance = z.enum(["low", "normal", "high"]);

export const mailSummarySchema = z.object({
  id: z.string().describe("Identifiant opaque du mail, stable tant qu'il reste dans le même dossier"),
  conversationId: z
    .string()
    .nullable()
    .describe("Identifiant opaque de la conversation : les mails d'un même échange partagent la même valeur"),
  folderId: z.string().nullable(),
  subject: z.string(),
  preview: z.string().describe("Début du texte, sans mise en forme"),
  from: mailAddressSchema.nullable(),
  to: z.array(mailAddressSchema),
  receivedAt: dateTime.nullable(),
  sentAt: dateTime.nullable(),
  isRead: z.boolean(),
  isDraft: z.boolean(),
  hasAttachments: z.boolean(),
  flagged: z.boolean(),
  importance: mailImportance,
  webLink: z.url().nullable().describe("Ouvre le mail dans Outlook sur le web"),
  senderLogo: z
    .url()
    .nullable()
    .describe(
      "Image de l'expéditeur, à afficher dans un `<img>` : la photo de profil Avenoir si l'expéditeur est l'utilisateur lui-même (un de ses comptes mail), sinon sa photo Google si elle figure dans les contacts ou « autres contacts » d'un compte Gmail connecté, sinon le logo de la marque de son domaine. `null` pour une adresse perso inconnue (Gmail, Outlook.com…). Le logo peut répondre `404` : affichez alors les initiales.",
    ),
});

export const mailLogoParamsSchema = z.strictObject({
  domain: z.string().describe("Domaine de l'expéditeur, tel que donné dans `senderLogo`"),
});

export const unifiedMailSchema = mailSummarySchema.extend({
  accountId: z.uuid().describe("Compte auquel appartient le mail, pour les routes `/users/me/mail/accounts/:accountId/...`"),
});

export const mailAttachmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  contentType: z.string(),
  size: z.int(),
  isInline: z.boolean(),
  kind: z
    .enum(["file", "item", "reference"])
    .describe("`file` : fichier ; `item` : mail joint (téléchargé en .eml) ; `reference` : lien OneDrive, non téléchargeable"),
});

export const mailMessageSchema = mailSummarySchema.extend({
  cc: z.array(mailAddressSchema),
  bcc: z.array(mailAddressSchema),
  replyTo: z.array(mailAddressSchema),
  body: z.object({
    html: z.string().describe("HTML nettoyé côté serveur, à afficher dans une iframe `sandbox`"),
    remoteImagesBlocked: z
      .boolean()
      .describe(
        "Des images distantes ont été retirées ; rechargez avec `images=true` pour les afficher, ou faites confiance à l'expéditeur avec `POST /users/me/mail/trusted-senders`",
      ),
  }),
  attachments: z.array(mailAttachmentSchema),
  senderTrusted: z
    .boolean()
    .describe("L'expéditeur est dans les expéditeurs de confiance : ses images distantes s'affichent toujours"),
});

export const mailTrustSenderSchema = z.object({ email: z.email().describe("Adresse de l'expéditeur") });

export const mailTrustedSenderParamsSchema = z.object({ email: z.email().describe("Adresse de l'expéditeur") });

export const mailFolderSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: z.enum(["inbox", "drafts", "sent", "deleted", "junk", "archive"]).nullable(),
  parentId: z.string().nullable(),
  childCount: z.int(),
  unreadCount: z.int(),
  totalCount: z.int(),
});

export const mailDiscoverySchema = z.discriminatedUnion("method", [
  z.object({
    method: z.literal("oauth").describe("Connexion par le fournisseur : appelez `connectPath` puis redirigez vers l'URL renvoyée"),
    provider: z.enum(["outlook", "gmail"]),
    connectPath: z.string().describe("Route à appeler en `POST` pour obtenir l'URL de consentement"),
    available: z.boolean().describe("Ce type de compte est configuré sur le serveur"),
    email: z.email(),
    providerName: z.string(),
    brand: mailBrandKey,
  }),
  z.object({
    method: z.literal("password").describe("Connexion IMAP/SMTP avec mot de passe"),
    provider: z.enum(["imap"]),
    available: z.boolean().describe("Ce type de compte est configuré sur le serveur"),
    email: z.email(),
    providerName: z.string().nullable(),
    brand: mailBrandKey,
    username: z.string().describe("Identifiant à proposer, modifiable"),
    imap: mailServerSchema,
    smtp: mailServerSchema,
    source: z
      .enum(["known", "autoconfig", "ispdb", "srv", "guess"])
      .describe("D'où vient la configuration ; `guess` est une supposition à confirmer par l'utilisateur"),
    verified: z.boolean(),
    appPassword: z
      .object({ url: z.url() })
      .nullable()
      .describe("Ce fournisseur exige un mot de passe d'application : lien vers la page où le créer"),
  }),
]);
