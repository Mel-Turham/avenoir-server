import { z } from "zod";
import {
  accentColorEnum,
  calendarViewEnum,
  departmentEnum,
  eventStatusEnum,
  invitationStatusEnum,
  taskColumnIconEnum,
  taskPriorityEnum,
  timeFormatEnum,
  userColorEnum,
  userStatusEnum,
  workspaceKindEnum,
  workspaceRoleEnum,
} from "@/models";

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
