import { z } from "zod";
import {
  API_DESCRIPTION,
  OPERATION_DESCRIPTIONS,
  SCHEMA_DESCRIPTIONS,
  TAG_DESCRIPTIONS,
} from "@/docs/descriptions";
import {
  attachmentSchema,
  categorySchema,
  categoryStatsSchema,
  conversationSchema,
  dashboardSchema,
  errorSchema,
  eventSchema,
  calendarIntegrationSchema,
  mailAttachmentSchema,
  mailDiscoverySchema,
  mailFolderSchema,
  mailMessageSchema,
  mailLogoParamsSchema,
  mailTrustedSenderParamsSchema,
  mailTrustSenderSchema,
  mailSummarySchema,
  unifiedMailSchema,
  invitationSchema,
  memberSchema,
  membershipSchema,
  memberStatsSchema,
  messageSchema,
  notificationSchema,
  mailAccountSchema,
  paginationSchema,
  receivedInvitationSchema,
  sessionSchema,
  settingsSchema,
  signUpUserSchema,
  taskColumnSchema,
  taskSchema,
  timezoneSchema,
  userSchema,
  workspaceSchema,
} from "@/docs/schemas";
import {
  requestResetPasswordSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  signInSchema,
  signUpSchema,
  verifyEmailSchema,
  verifyResetCodeSchema,
} from "@/modules/auth/auth.schema";
import {
  changePasswordSchema,
  deleteAccountSchema,
  updateProfileSchema,
  updateSettingsSchema,
} from "@/modules/users/users.schema";
import {
  createWorkspaceSchema,
  invitationListQuerySchema,
  invitationParamsSchema,
  invitationTokenParamsSchema,
  inviteSchema,
  memberParamsSchema,
  receivedInvitationParamsSchema,
  transferOwnershipSchema,
  updateMemberSchema,
  updateWorkspaceSchema,
  workspaceParamsSchema,
} from "@/modules/workspaces/workspaces.schema";
import { paginationQuerySchema } from "@/lib/pagination";
import {
  createEventSchema,
  eventListQuerySchema,
  eventParamsSchema,
  updateEventSchema,
} from "@/modules/events/events.schema";
import {
  categoryParamsSchema,
  columnParamsSchema,
  createCategorySchema,
  createColumnSchema,
  createTaskSchema,
  moveColumnSchema,
  moveTaskSchema,
  sortColumnSchema,
  taskListQuerySchema,
  taskParamsSchema,
  updateCategorySchema,
  updateColumnSchema,
  updateTaskSchema,
} from "@/modules/tasks/tasks.schema";
import { timezoneListQuerySchema } from "@/modules/timezones/timezones.schema";
import { sessionParamsSchema } from "@/modules/sessions/sessions.schema";
import {
  addMembersSchema,
  attachmentListQuerySchema,
  conversationListQuerySchema,
  conversationMemberParamsSchema,
  conversationParamsSchema,
  createConversationSchema,
  messageListQuerySchema,
  messageParamsSchema,
  pinSchema,
  sendMessageSchema,
  updateConversationSchema,
} from "@/modules/chat/chat.schema";
import {
  notificationListQuerySchema,
  notificationParamsSchema,
  pushSubscriptionSchema,
  pushUnsubscribeSchema,
  readAllSchema,
  updateNotificationSchema,
} from "@/modules/notifications/notifications.schema";
import {
  calendarSelectionSchema,
  disconnectQuerySchema,
} from "@/modules/integrations/integrations.schema";
import {
  accountParamsSchema as mailAccountParamsSchema,
  attachmentParamsSchema as mailAttachmentParamsSchema,
  createAccountSchema as mailCreateAccountSchema,
  deleteMessageQuerySchema as mailDeleteQuerySchema,
  discoverSchema as mailDiscoverSchema,
  foldersQuerySchema as mailFoldersQuerySchema,
  forwardMessageSchema as mailForwardSchema,
  listMessagesQuerySchema as mailListQuerySchema,
  messageParamsSchema as mailParamsSchema,
  messageQuerySchema as mailMessageQuerySchema,
  replyMessageSchema as mailReplySchema,
  sendMessageSchema as mailSendSchema,
  unifiedInboxQuerySchema as mailUnifiedQuerySchema,
  updateAccountSchema as mailUpdateAccountSchema,
  updateMessageSchema as mailUpdateSchema,
} from "@/modules/mail/mail.schema";
import { REFRESH_COOKIE } from "@/utils/cookies";

type JsonSchema = Record<string, unknown>;
type Shape = z.ZodObject<z.ZodRawShape>;

const toJson = (schema: z.ZodType, io: "input" | "output") => {
  const { $schema: _ignored, ...json } = z.toJSONSchema(schema, {
    io,
    unrepresentable: "any",
  }) as JsonSchema;
  return json;
};

const COMPONENTS = {
  User: userSchema,
  SignUpUser: signUpUserSchema,
  Settings: settingsSchema,
  Workspace: workspaceSchema,
  Member: memberSchema,
  Membership: membershipSchema,
  Invitation: invitationSchema,
  ReceivedInvitation: receivedInvitationSchema,
  TaskColumn: taskColumnSchema,
  Category: categorySchema,
  Task: taskSchema,
  Event: eventSchema,
  MemberStats: memberStatsSchema,
  Dashboard: dashboardSchema,
  CategoryStats: categoryStatsSchema,
  Timezone: timezoneSchema,
  Session: sessionSchema,
  Conversation: conversationSchema,
  Message: messageSchema,
  Attachment: attachmentSchema,
  Notification: notificationSchema,
  CalendarIntegration: calendarIntegrationSchema,
  MailAccount: mailAccountSchema,
  MailDiscovery: mailDiscoverySchema,
  MailSummary: mailSummarySchema,
  UnifiedMail: unifiedMailSchema,
  MailMessage: mailMessageSchema,
  MailFolder: mailFolderSchema,
  MailAttachment: mailAttachmentSchema,
  Pagination: paginationSchema,
  Error: errorSchema,
} as const;

type ComponentName = keyof typeof COMPONENTS;

const ref = (name: ComponentName) => ({ $ref: `#/components/schemas/${name}` });
const arrayOf = (name: ComponentName) => ({ type: "array", items: ref(name) });

const success = (properties: Record<string, JsonSchema>) => ({
  type: "object",
  properties: { status: { const: "success" }, ...properties },
  required: ["status", ...Object.keys(properties)],
});

const paginated = (properties: Record<string, JsonSchema>) =>
  success({ ...properties, pagination: ref("Pagination") });

const message = { type: "string" };

const ERRORS: Record<number, string> = {
  400: "Requête refusée par une règle métier",
  401: "Token absent, invalide ou expiré",
  403: "Droits insuffisants",
  404: "Ressource introuvable (ou espace dont vous n'êtes pas membre)",
  409: "Conflit avec l'état actuel de la ressource",
  410: "Invitation déjà acceptée, refusée, annulée ou expirée",
  413: "Fichier trop volumineux",
  422: "Données invalides, détail par champ dans `errors`",
  429: "Trop de requêtes",
  502: "Échec du service externe (Cloudinary, Microsoft Graph)",
  503: "Service non configuré sur le serveur",
};

type Operation = {
  method: "get" | "post" | "put" | "patch" | "delete";
  path: string;
  tag: string;
  summary: string;
  description?: string;
  auth?: boolean;
  params?: Shape;
  query?: Shape;
  body?: z.ZodType;
  file?: string;
  upload?: {
    field: string;
    description: string;
    extra?: Record<string, JsonSchema>;
    required?: string[];
  };
  ok: { status?: number; description: string; schema?: JsonSchema };
  errors?: number[];
};

const parameters = (schema: Shape | undefined, location: "path" | "query") => {
  if (!schema) return [];
  const json = toJson(schema, "input") as {
    properties?: Record<string, JsonSchema>;
    required?: string[];
  };
  return Object.entries(json.properties ?? {}).map(([name, property]) => ({
    name,
    in: location,
    required: location === "path" || (json.required ?? []).includes(name),
    schema: property,
  }));
};

const requestBody = (op: Operation) => {
  if (op.upload) {
    return {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            properties: {
              [op.upload.field]: {
                type: "array",
                items: { type: "string", format: "binary" },
                description: op.upload.description,
              },
              ...op.upload.extra,
            },
            required: op.upload.required ?? [op.upload.field],
          },
        },
      },
    };
  }
  if (op.file) {
    return {
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            properties: {
              [op.file]: {
                type: "string",
                format: "binary",
                description: "JPEG, PNG ou WebP, 5 Mo maximum",
              },
            },
            required: [op.file],
          },
        },
      },
    };
  }
  if (!op.body) return undefined;
  return {
    required: true,
    content: { "application/json": { schema: toJson(op.body, "input") } },
  };
};

const responses = (op: Operation) => {
  const codes = new Set(op.errors ?? []);
  if (op.auth) codes.add(401);
  if (op.body || op.params || op.query || op.file || op.upload) codes.add(422);
  codes.add(429);

  const status = op.ok.status ?? 200;
  return {
    [status]: {
      description: op.ok.description,
      ...(op.ok.schema && {
        content: { "application/json": { schema: op.ok.schema } },
      }),
    },
    ...Object.fromEntries(
      [...codes]
        .sort((a, b) => a - b)
        .map((code) => [
          code,
          {
            description: ERRORS[code],
            content: { "application/json": { schema: ref("Error") } },
          },
        ]),
    ),
  };
};

const toOpenApiPath = (path: string) => path.replace(/:(\w+)/g, "{$1}");

const operations: Operation[] = [
  {
    method: "get",
    path: "/health",
    tag: "Health",
    summary: "État du service",
    ok: {
      description: "Service disponible",
      schema: {
        type: "object",
        properties: {
          status: { const: "ok" },
          message,
          uptime: { type: "number" },
        },
      },
    },
  },
  {
    method: "get",
    path: "/health/db",
    tag: "Health",
    summary: "État de la base de données",
    ok: {
      description: "Base de données joignable (503 sinon)",
      schema: {
        type: "object",
        properties: { status: { const: "ok" }, database: { const: "up" } },
      },
    },
  },

  {
    method: "post",
    path: "/auth/signup",
    tag: "Auth",
    summary: "Créer un compte",
    description:
      "Crée le compte et son espace personnel, puis envoie l'email de vérification. Le mot de passe exige 8 caractères, une minuscule, une majuscule, un chiffre et un symbole.",
    body: signUpSchema,
    ok: {
      status: 201,
      description: "Compte créé, email non vérifié",
      schema: success({ user: ref("SignUpUser") }),
    },
    errors: [409],
  },
  {
    method: "post",
    path: "/auth/verify-email",
    tag: "Auth",
    summary: "Vérifier l'email",
    description:
      "Valide le token reçu par email et ouvre une session (pose le cookie de refresh).",
    body: verifyEmailSchema,
    ok: {
      description: "Email vérifié, session ouverte",
      schema: success({ user: ref("User"), accessToken: { type: "string" } }),
    },
    errors: [400],
  },
  {
    method: "post",
    path: "/auth/resend-verification-email",
    tag: "Auth",
    summary: "Renvoyer l'email de vérification",
    body: resendVerificationSchema,
    ok: {
      description: "Email renvoyé si le compte existe et n'est pas vérifié",
      schema: success({ message }),
    },
  },
  {
    method: "post",
    path: "/auth/signin",
    tag: "Auth",
    summary: "Se connecter",
    description:
      "Renvoie un access token (15 min) et pose le cookie de refresh httpOnly.",
    body: signInSchema,
    ok: {
      description: "Connecté",
      schema: success({ user: ref("User"), accessToken: { type: "string" } }),
    },
    errors: [401, 403],
  },
  {
    method: "post",
    path: "/auth/refresh-token",
    tag: "Auth",
    summary: "Renouveler l'access token",
    description: `Utilise le cookie \`${REFRESH_COOKIE}\` et le remplace (rotation).`,
    ok: {
      description: "Nouvelle session",
      schema: success({ user: ref("User"), accessToken: { type: "string" } }),
    },
    errors: [401],
  },
  {
    method: "post",
    path: "/auth/signout",
    tag: "Auth",
    summary: "Se déconnecter",
    description: "Révoque la session du cookie de refresh et l'efface.",
    ok: { status: 204, description: "Déconnecté" },
  },
  {
    method: "post",
    path: "/auth/request-reset-password",
    tag: "Auth",
    summary: "Demander un code de réinitialisation",
    description: "Envoie un code à 6 chiffres par email (valable 10 minutes).",
    body: requestResetPasswordSchema,
    ok: {
      description: "Demande prise en compte (même si l'email n'existe pas)",
      schema: success({ message }),
    },
  },
  {
    method: "post",
    path: "/auth/verify-reset-code",
    tag: "Auth",
    summary: "Vérifier le code de réinitialisation",
    body: verifyResetCodeSchema,
    ok: {
      description: "Code valide : jeton à utiliser pour /auth/reset-password",
      schema: success({ resetToken: { type: "string" } }),
    },
    errors: [400],
  },
  {
    method: "post",
    path: "/auth/reset-password",
    tag: "Auth",
    summary: "Définir un nouveau mot de passe",
    description: "Déconnecte toutes les sessions existantes.",
    body: resetPasswordSchema,
    ok: { description: "Mot de passe modifié", schema: success({ message }) },
    errors: [400],
  },
  {
    method: "get",
    path: "/auth/google",
    tag: "Auth",
    summary: "Connexion Google",
    description:
      "Redirige vers Google (OAuth 2.0 + PKCE). À ouvrir dans le navigateur, pas en fetch.",
    ok: { status: 302, description: "Redirection vers Google" },
  },
  {
    method: "get",
    path: "/auth/google/callback",
    tag: "Auth",
    summary: "Retour de Google",
    description:
      "Ouvre la session puis redirige vers `/auth/callback` du front, ou vers `/signin?error=…` en cas d'échec.",
    ok: { status: 302, description: "Redirection vers le front" },
  },

  {
    method: "get",
    path: "/users/me",
    tag: "Users",
    summary: "Mon profil et mes préférences",
    auth: true,
    ok: {
      description: "Profil et préférences",
      schema: success({ user: ref("User"), settings: ref("Settings") }),
    },
  },
  {
    method: "patch",
    path: "/users/me",
    tag: "Users",
    summary: "Modifier mon profil",
    description:
      'Au moins un champ. `phone` et `location` s\'effacent avec `""` ou `null`. `email` et `userAvatar` ne sont pas modifiables ici.',
    auth: true,
    body: updateProfileSchema,
    ok: {
      description: "Profil mis à jour",
      schema: success({ user: ref("User") }),
    },
    errors: [409],
  },
  {
    method: "delete",
    path: "/users/me",
    tag: "Users",
    summary: "Supprimer mon compte",
    description:
      "Définitif : sessions, préférences, photo et espaces dont je suis owner sont supprimés.",
    auth: true,
    body: deleteAccountSchema,
    ok: { status: 204, description: "Compte supprimé" },
    errors: [400],
  },
  {
    method: "put",
    path: "/users/me/avatar",
    tag: "Users",
    summary: "Changer ma photo de profil",
    description:
      "Recadrée en 512×512 et convertie en WebP. 20 changements par heure.",
    auth: true,
    file: "avatar",
    ok: {
      description: "Photo enregistrée",
      schema: success({ user: ref("User") }),
    },
    errors: [413, 502],
  },
  {
    method: "delete",
    path: "/users/me/avatar",
    tag: "Users",
    summary: "Retirer ma photo de profil",
    auth: true,
    ok: {
      description: "Photo retirée",
      schema: success({ user: ref("User") }),
    },
  },
  {
    method: "get",
    path: "/users/me/settings",
    tag: "Users",
    summary: "Mes préférences",
    auth: true,
    ok: {
      description: "Préférences",
      schema: success({ settings: ref("Settings") }),
    },
  },
  {
    method: "patch",
    path: "/users/me/settings",
    tag: "Users",
    summary: "Modifier mes préférences",
    auth: true,
    body: updateSettingsSchema,
    ok: {
      description: "Préférences mises à jour",
      schema: success({ settings: ref("Settings") }),
    },
  },
  {
    method: "patch",
    path: "/users/me/password",
    tag: "Users",
    summary: "Changer mon mot de passe",
    description:
      "`currentPassword` est requis si le compte a déjà un mot de passe. Déconnecte les autres appareils, renvoie un nouvel access token et pose un nouveau cookie de refresh.",
    auth: true,
    body: changePasswordSchema,
    ok: {
      description: "Mot de passe modifié",
      schema: success({ accessToken: { type: "string" } }),
    },
    errors: [400],
  },

  {
    method: "get",
    path: "/users/me/sessions",
    tag: "Sessions",
    summary: "Lister mes sessions actives",
    auth: true,
    query: paginationQuerySchema,
    ok: {
      description: "Sessions actives, la session courante en premier",
      schema: paginated({ sessions: arrayOf("Session") }),
    },
  },
  {
    method: "delete",
    path: "/users/me/sessions",
    tag: "Sessions",
    summary: "Déconnecter tous les autres appareils",
    auth: true,
    ok: {
      description: "Nombre de sessions révoquées",
      schema: success({ revoked: { type: "integer", minimum: 0 } }),
    },
  },
  {
    method: "delete",
    path: "/users/me/sessions/:sessionId",
    tag: "Sessions",
    summary: "Révoquer une session",
    auth: true,
    params: sessionParamsSchema,
    ok: { status: 204, description: "Session révoquée" },
    errors: [400, 404],
  },

  {
    method: "get",
    path: "/timezones",
    tag: "Fuseaux horaires",
    summary: "Lister et rechercher les fuseaux horaires",
    description:
      "Route publique, 20 fuseaux par page par défaut. `search` filtre sur l'identifiant, la ville, le nom, l'abréviation et le décalage ; plusieurs mots doivent tous correspondre. La réponse peut être mise en cache une heure.",
    query: timezoneListQuerySchema,
    ok: {
      description: "Fuseaux horaires",
      schema: paginated({ timezones: arrayOf("Timezone") }),
    },
    errors: [422],
  },

  {
    method: "get",
    path: "/users/me/invitations",
    tag: "Invitations reçues",
    summary: "Mes invitations en attente",
    auth: true,
    query: paginationQuerySchema,
    ok: {
      description: "Invitations adressées à mon email, en attente et valides",
      schema: paginated({ invitations: arrayOf("ReceivedInvitation") }),
    },
  },
  {
    method: "post",
    path: "/users/me/invitations/:invitationId/accept",
    tag: "Invitations reçues",
    summary: "Accepter une invitation reçue",
    description: "Mon email doit être vérifié.",
    auth: true,
    params: receivedInvitationParamsSchema,
    ok: {
      description: "Je rejoins l'espace",
      schema: success({ workspace: ref("Workspace") }),
    },
    errors: [403, 404, 409, 410],
  },
  {
    method: "post",
    path: "/users/me/invitations/:invitationId/decline",
    tag: "Invitations reçues",
    summary: "Refuser une invitation reçue",
    auth: true,
    params: receivedInvitationParamsSchema,
    ok: {
      description: "Invitation refusée",
      schema: success({ invitation: ref("ReceivedInvitation") }),
    },
    errors: [404, 409, 410],
  },

  {
    method: "get",
    path: "/workspaces",
    tag: "Workspaces",
    summary: "Mes espaces",
    description: "L'espace personnel en premier. Il est créé s'il manque.",
    auth: true,
    query: paginationQuerySchema,
    ok: {
      description: "Espaces dont je suis membre",
      schema: paginated({ workspaces: arrayOf("Workspace") }),
    },
  },
  {
    method: "post",
    path: "/workspaces",
    tag: "Workspaces",
    summary: "Créer un espace d'équipe",
    description: "Je deviens owner. Le nom doit être unique parmi mes espaces.",
    auth: true,
    body: createWorkspaceSchema,
    ok: {
      status: 201,
      description: "Espace créé",
      schema: success({ workspace: ref("Workspace") }),
    },
    errors: [409],
  },
  {
    method: "get",
    path: "/workspaces/:workspaceId",
    tag: "Workspaces",
    summary: "Détail d'un espace",
    auth: true,
    params: workspaceParamsSchema,
    ok: {
      description: "Espace",
      schema: success({ workspace: ref("Workspace") }),
    },
    errors: [404],
  },
  {
    method: "patch",
    path: "/workspaces/:workspaceId",
    tag: "Workspaces",
    summary: "Modifier un espace",
    description: "Owner ou admin.",
    auth: true,
    params: workspaceParamsSchema,
    body: updateWorkspaceSchema,
    ok: {
      description: "Espace mis à jour",
      schema: success({ workspace: ref("Workspace") }),
    },
    errors: [403, 404, 409],
  },
  {
    method: "delete",
    path: "/workspaces/:workspaceId",
    tag: "Workspaces",
    summary: "Supprimer un espace",
    description:
      "Owner uniquement. Impossible sur l'espace personnel. Membres, invitations et image sont supprimés.",
    auth: true,
    params: workspaceParamsSchema,
    ok: { status: 204, description: "Espace supprimé" },
    errors: [400, 403, 404],
  },
  {
    method: "post",
    path: "/workspaces/:workspaceId/transfer-ownership",
    tag: "Workspaces",
    summary: "Transférer la propriété",
    description:
      "Owner uniquement, pas sur l'espace personnel. `memberId` doit être un admin de l'espace : il devient owner et l'ancien owner devient admin. Renvoie l'espace vu par l'ancien owner (`myRole: admin`). `409` si les rôles ont changé entre-temps.",
    auth: true,
    params: workspaceParamsSchema,
    body: transferOwnershipSchema,
    ok: {
      description: "Propriété transférée",
      schema: success({ workspace: ref("Workspace") }),
    },
    errors: [400, 403, 404, 409],
  },
  {
    method: "put",
    path: "/workspaces/:workspaceId/image",
    tag: "Workspaces",
    summary: "Changer l'image de l'espace",
    description:
      "Owner ou admin. Recadrée en 512×512 et convertie en WebP. Sans image, le front affiche la couleur.",
    auth: true,
    params: workspaceParamsSchema,
    file: "image",
    ok: {
      description: "Image enregistrée",
      schema: success({ workspace: ref("Workspace") }),
    },
    errors: [403, 404, 413, 502],
  },
  {
    method: "delete",
    path: "/workspaces/:workspaceId/image",
    tag: "Workspaces",
    summary: "Retirer l'image de l'espace",
    description: "Owner ou admin. L'espace reprend sa couleur.",
    auth: true,
    params: workspaceParamsSchema,
    ok: {
      description: "Image retirée",
      schema: success({ workspace: ref("Workspace") }),
    },
    errors: [403, 404],
  },

  {
    method: "get",
    path: "/workspaces/:workspaceId/members",
    tag: "Membres",
    summary: "Membres d'un espace",
    description: "`members[i]` et `memberships[i]` décrivent la même personne.",
    auth: true,
    params: workspaceParamsSchema,
    query: paginationQuerySchema,
    ok: {
      description: "Membres et rôles",
      schema: paginated({
        members: arrayOf("Member"),
        memberships: arrayOf("Membership"),
      }),
    },
    errors: [404],
  },
  {
    method: "get",
    path: "/workspaces/:workspaceId/members/:memberId",
    tag: "Membres",
    summary: "Détail d'un membre",
    auth: true,
    params: memberParamsSchema,
    ok: {
      description: "Membre",
      schema: success({ member: ref("Member"), membership: ref("Membership") }),
    },
    errors: [404],
  },
  {
    method: "patch",
    path: "/workspaces/:workspaceId/members/:memberId",
    tag: "Membres",
    summary: "Modifier un membre",
    description:
      "`role` : l'owner gère les admins et les membres, un admin ne gère que les membres (il ne peut ni promouvoir en admin ni modifier un admin). Le rôle de l'owner ne change que par `/transfer-ownership`. `jobTitle` et `department` : le membre lui-même, ou quelqu'un qui peut gérer son rôle.",
    auth: true,
    params: memberParamsSchema,
    body: updateMemberSchema,
    ok: {
      description: "Membre mis à jour",
      schema: success({ member: ref("Member"), membership: ref("Membership") }),
    },
    errors: [400, 403, 404],
  },
  {
    method: "delete",
    path: "/workspaces/:workspaceId/members/:memberId",
    tag: "Membres",
    summary: "Retirer un membre ou quitter l'espace",
    description:
      "Tout membre peut se retirer lui-même. Pour retirer quelqu'un : l'owner retire admins et membres, un admin ne retire que des membres. L'owner ne peut ni quitter ni être retiré : il transfère d'abord la propriété.",
    auth: true,
    params: memberParamsSchema,
    ok: { status: 204, description: "Membre retiré" },
    errors: [400, 403, 404],
  },

  {
    method: "get",
    path: "/workspaces/:workspaceId/invitations",
    tag: "Invitations",
    summary: "Invitations d'un espace",
    description:
      "Owner ou admin. Sans `status` : les invitations en cours (en attente ou expirées). `all` renvoie tout l'historique.",
    auth: true,
    params: workspaceParamsSchema,
    query: invitationListQuerySchema,
    ok: {
      description: "Invitations",
      schema: paginated({ invitations: arrayOf("Invitation") }),
    },
    errors: [403, 404],
  },
  {
    method: "post",
    path: "/workspaces/:workspaceId/invitations",
    tag: "Invitations",
    summary: "Inviter des membres",
    description:
      "Owner ou admin, pas dans l'espace personnel. Seul l'owner peut inviter avec `role: admin`. 20 adresses maximum, valables 7 jours. Les adresses refusées sont signalées dans `errors` : « Déjà membre », « Déjà invité·e », « Vous ne pouvez pas vous inviter vous-même ».",
    auth: true,
    params: workspaceParamsSchema,
    body: inviteSchema,
    ok: {
      status: 201,
      description: "Invitations créées et emails envoyés",
      schema: success({ invitations: arrayOf("Invitation") }),
    },
    errors: [400, 403, 404],
  },
  {
    method: "post",
    path: "/workspaces/:workspaceId/invitations/:invitationId/resend",
    tag: "Invitations",
    summary: "Renvoyer une invitation",
    description:
      "Owner ou admin ; une invitation `admin` ne peut être renvoyée que par l'owner. Nouveau lien, expiration repoussée de 7 jours. Possible tant que l'invitation n'a pas reçu de réponse.",
    auth: true,
    params: invitationParamsSchema,
    ok: {
      description: "Invitation renvoyée",
      schema: success({ invitation: ref("Invitation") }),
    },
    errors: [403, 404, 409, 410],
  },
  {
    method: "delete",
    path: "/workspaces/:workspaceId/invitations/:invitationId",
    tag: "Invitations",
    summary: "Révoquer une invitation",
    description:
      "Owner ou admin ; une invitation `admin` ne peut être révoquée que par l'owner. Le lien cesse de fonctionner ; l'invitation reste dans l'historique avec le statut `revoked`.",
    auth: true,
    params: invitationParamsSchema,
    ok: {
      description: "Invitation révoquée",
      schema: success({ invitation: ref("Invitation") }),
    },
    errors: [403, 404, 409, 410],
  },

  {
    method: "get",
    path: "/workspaces/:workspaceId/task-columns",
    tag: "Boards",
    summary: "Boards d'un espace",
    description: "Dans l'ordre d'affichage du tableau, de gauche à droite.",
    auth: true,
    params: workspaceParamsSchema,
    query: paginationQuerySchema,
    ok: {
      description: "Boards",
      schema: paginated({ taskColumns: arrayOf("TaskColumn") }),
    },
    errors: [404],
  },
  {
    method: "post",
    path: "/workspaces/:workspaceId/task-columns",
    tag: "Boards",
    summary: "Créer un board",
    description:
      "Ajouté à la fin du tableau. L'`id` est généré à partir du nom (`Terminé` donne `termine`, puis `termine_2` si l'id est déjà pris). Par défaut : couleur `blue`, icône `bookmark`.",
    auth: true,
    params: workspaceParamsSchema,
    body: createColumnSchema,
    ok: {
      status: 201,
      description: "Board créé",
      schema: success({ taskColumn: ref("TaskColumn") }),
    },
    errors: [404, 409],
  },
  {
    method: "patch",
    path: "/workspaces/:workspaceId/task-columns/:columnId",
    tag: "Boards",
    summary: "Modifier un board",
    description: "Nom, couleur ou icône. L'`id` ne change pas, les tâches restent dans le board.",
    auth: true,
    params: columnParamsSchema,
    body: updateColumnSchema,
    ok: {
      description: "Board modifié",
      schema: success({ taskColumn: ref("TaskColumn") }),
    },
    errors: [404, 409],
  },
  {
    method: "post",
    path: "/workspaces/:workspaceId/task-columns/:columnId/move",
    tag: "Boards",
    summary: "Déplacer un board",
    description: "Place le board avant `beforeId`, ou à la fin avec `beforeId: null`. Renvoie tous les boards dans leur nouvel ordre.",
    auth: true,
    params: columnParamsSchema,
    body: moveColumnSchema,
    ok: {
      description: "Nouvel ordre des boards",
      schema: success({ taskColumns: arrayOf("TaskColumn") }),
    },
    errors: [404],
  },
  {
    method: "post",
    path: "/workspaces/:workspaceId/task-columns/:columnId/sort",
    tag: "Boards",
    summary: "Trier les tâches d'un board",
    description: "Réordonne durablement les tâches du board : par priorité (haute, moyenne, basse) ou par échéance (les tâches sans date à la fin). Le tri est stable : à égalité, l'ordre actuel est conservé.",
    auth: true,
    params: columnParamsSchema,
    body: sortColumnSchema,
    ok: {
      description: "Board trié",
      schema: success({ taskColumn: ref("TaskColumn"), sortedTasks: { type: "integer" } }),
    },
    errors: [404],
  },

  {
    method: "get",
    path: "/workspaces/:workspaceId/categories",
    tag: "Catégories",
    summary: "Catégories d'un espace",
    auth: true,
    params: workspaceParamsSchema,
    query: paginationQuerySchema,
    ok: {
      description: "Catégories",
      schema: paginated({ categories: arrayOf("Category") }),
    },
    errors: [404],
  },
  {
    method: "post",
    path: "/workspaces/:workspaceId/categories",
    tag: "Catégories",
    summary: "Créer une catégorie",
    description: "L'`id` est généré à partir du nom (`Projet Alpha` donne `cat-projet-alpha`). Couleur `blue` par défaut. Le nom doit être unique dans l'espace.",
    auth: true,
    params: workspaceParamsSchema,
    body: createCategorySchema,
    ok: {
      status: 201,
      description: "Catégorie créée",
      schema: success({ category: ref("Category") }),
    },
    errors: [404, 409],
  },
  {
    method: "patch",
    path: "/workspaces/:workspaceId/categories/:categoryId",
    tag: "Catégories",
    summary: "Modifier une catégorie",
    description: "`description` s'efface avec `\"\"` ou `null`.",
    auth: true,
    params: categoryParamsSchema,
    body: updateCategorySchema,
    ok: {
      description: "Catégorie modifiée",
      schema: success({ category: ref("Category") }),
    },
    errors: [404, 409],
  },
  {
    method: "delete",
    path: "/workspaces/:workspaceId/categories/:categoryId",
    tag: "Catégories",
    summary: "Supprimer une catégorie",
    description: "Ses tâches et ses événements passent dans la première catégorie restante, renvoyée dans `fallbackCategoryId`. La dernière catégorie de l'espace ne peut être supprimée que si rien ne l'utilise ; `fallbackCategoryId` vaut alors `null`.",
    auth: true,
    params: categoryParamsSchema,
    ok: {
      description: "Catégorie supprimée",
      schema: success({
        fallbackCategoryId: { type: ["string", "null"], description: "Catégorie qui reçoit les tâches, `null` si la dernière catégorie a été supprimée" },
        movedTasks: { type: "integer", description: "Nombre de tâches déplacées" },
        movedEvents: { type: "integer", description: "Nombre d'événements déplacés" },
      }),
    },
    errors: [400, 404],
  },

  {
    method: "get",
    path: "/workspaces/:workspaceId/tasks",
    tag: "Tâches",
    summary: "Tâches d'un espace",
    description: "Triées par board puis par position dans le board. Filtres combinables, identiques à ceux du front : recherche dans le titre (`q`), échéance (`due`), assigné, priorité et catégorie. Avec `status`, renvoie un seul board. Les échéances sont calculées dans le fuseau horaire de l'utilisateur connecté.",
    auth: true,
    params: workspaceParamsSchema,
    query: taskListQuerySchema,
    ok: {
      description: "Tâches",
      schema: paginated({ tasks: arrayOf("Task") }),
    },
    errors: [404],
  },
  {
    method: "post",
    path: "/workspaces/:workspaceId/tasks",
    tag: "Tâches",
    summary: "Créer une tâche",
    description: "Seul `title` est obligatoire, comme dans l'ajout rapide du front : la tâche va alors dans le premier board, avec la première catégorie et la priorité `medium`. Il faut que l'espace ait au moins un board. La nouvelle tâche est placée en haut de son board. `assigneeId` doit être un membre de l'espace.",
    auth: true,
    params: workspaceParamsSchema,
    body: createTaskSchema,
    ok: {
      status: 201,
      description: "Tâche créée",
      schema: success({ task: ref("Task") }),
    },
    errors: [404],
  },
  {
    method: "get",
    path: "/workspaces/:workspaceId/tasks/:taskId",
    tag: "Tâches",
    summary: "Détail d'une tâche",
    auth: true,
    params: taskParamsSchema,
    ok: { description: "Tâche", schema: success({ task: ref("Task") }) },
    errors: [404],
  },
  {
    method: "patch",
    path: "/workspaces/:workspaceId/tasks/:taskId",
    tag: "Tâches",
    summary: "Modifier une tâche",
    description: "Envoyez uniquement les champs à modifier. Retirer la date (`dueDate: null`) retire aussi l'heure. Changer de `status` place la tâche en haut du nouveau board ; pour la placer précisément, utilisez `/move`.",
    auth: true,
    params: taskParamsSchema,
    body: updateTaskSchema,
    ok: { description: "Tâche modifiée", schema: success({ task: ref("Task") }) },
    errors: [404],
  },
  {
    method: "delete",
    path: "/workspaces/:workspaceId/tasks/:taskId",
    tag: "Tâches",
    summary: "Supprimer une tâche",
    auth: true,
    params: taskParamsSchema,
    ok: { status: 204, description: "Tâche supprimée" },
    errors: [404],
  },
  {
    method: "post",
    path: "/workspaces/:workspaceId/tasks/:taskId/move",
    tag: "Tâches",
    summary: "Déplacer une tâche",
    description: "Glisser-déposer du tableau : place la tâche dans le board `status`, juste avant la tâche `beforeId`, ou à la fin du board avec `beforeId: null`. `beforeId` doit être une tâche du board de destination.",
    auth: true,
    params: taskParamsSchema,
    body: moveTaskSchema,
    ok: { description: "Tâche déplacée", schema: success({ task: ref("Task") }) },
    errors: [404],
  },

  {
    method: "get",
    path: "/workspaces/:workspaceId/events",
    tag: "Calendrier",
    summary: "Événements d'un espace",
    description: "Pour afficher une vue jour, semaine ou mois, passez la période avec `from` et `to` : la liste contient les événements qui la chevauchent, y compris ceux qui ont commencé avant. Un événement « toute la journée » couvre ses jours de début à fin inclus. Triés par début, les événements « toute la journée » en premier. Filtres : participant, catégorie, statut et recherche dans le titre.",
    auth: true,
    params: workspaceParamsSchema,
    query: eventListQuerySchema,
    ok: {
      description: "Événements",
      schema: paginated({ events: arrayOf("Event") }),
    },
    errors: [404],
  },
  {
    method: "post",
    path: "/workspaces/:workspaceId/events",
    tag: "Calendrier",
    summary: "Créer un événement",
    description: "Tout membre de l'espace peut créer un événement. Sans `attendeeIds`, le créateur est le seul participant ; les participants doivent être membres de l'espace. Sans `categoryId`, la première catégorie de l'espace est utilisée. Un événement à heure fixe doit finir après son début ; un événement « toute la journée » peut finir le jour même.",
    auth: true,
    params: workspaceParamsSchema,
    body: createEventSchema,
    ok: {
      status: 201,
      description: "Événement créé",
      schema: success({ event: ref("Event") }),
    },
    errors: [404],
  },
  {
    method: "get",
    path: "/workspaces/:workspaceId/events/:eventId",
    tag: "Calendrier",
    summary: "Détail d'un événement",
    description: "`canEdit` indique si l'utilisateur connecté peut modifier ou supprimer l'événement.",
    auth: true,
    params: eventParamsSchema,
    ok: { description: "Événement", schema: success({ event: ref("Event") }) },
    errors: [404],
  },
  {
    method: "patch",
    path: "/workspaces/:workspaceId/events/:eventId",
    tag: "Calendrier",
    summary: "Modifier un événement",
    description: "Réservé à la personne qui a créé l'événement, à l'owner et aux admins. Envoyez uniquement les champs à modifier ; `attendeeIds` remplace la liste complète des participants. Pour annuler sans supprimer, passez `status: \"cancelled\"`.",
    auth: true,
    params: eventParamsSchema,
    body: updateEventSchema,
    ok: { description: "Événement modifié", schema: success({ event: ref("Event") }) },
    errors: [403, 404],
  },
  {
    method: "delete",
    path: "/workspaces/:workspaceId/events/:eventId",
    tag: "Calendrier",
    summary: "Supprimer un événement",
    description: "Réservé à la personne qui a créé l'événement, à l'owner et aux admins. Suppression définitive.",
    auth: true,
    params: eventParamsSchema,
    ok: { status: 204, description: "Événement supprimé" },
    errors: [403, 404],
  },

  {
    method: "get",
    path: "/workspaces/:workspaceId/team-stats",
    tag: "Équipe",
    summary: "Disponibilité et charge des membres",
    description: "Les indicateurs de la page Équipe, un par membre, dans l'ordre de la liste des membres. La semaine suit le réglage `weekStartsOn` et le fuseau horaire de l'utilisateur connecté ; `week.days` contient ses sept dates.",
    auth: true,
    params: workspaceParamsSchema,
    query: paginationQuerySchema,
    ok: {
      description: "Statistiques d'équipe",
      schema: paginated({
        stats: arrayOf("MemberStats"),
        week: {
          type: "object",
          properties: {
            start: { type: "string", format: "date-time" },
            end: { type: "string", format: "date-time" },
            days: { type: "array", items: { type: "string", format: "date" } },
          },
          required: ["start", "end", "days"],
        },
      }),
    },
    errors: [404],
  },

  {
    method: "get",
    path: "/workspaces/:workspaceId/dashboard",
    tag: "Dashboard",
    summary: "Tableau de bord",
    description: "Tout le haut de la page d'accueil en un seul appel : l'agenda du jour de l'utilisateur connecté, ses statistiques de la semaine, l'avancement des tâches de l'espace, les 8 tâches prioritaires et la disponibilité de l'équipe. C'est un objet de taille fixe, donc non paginé ; la liste détaillée des membres se trouve dans `/team-stats` et les catégories dans `/category-stats`.",
    auth: true,
    params: workspaceParamsSchema,
    ok: {
      description: "Tableau de bord",
      schema: success({ dashboard: ref("Dashboard") }),
    },
    errors: [404],
  },
  {
    method: "get",
    path: "/workspaces/:workspaceId/category-stats",
    tag: "Dashboard",
    summary: "Répartition par catégorie",
    description: "Une entrée par catégorie, dans l'ordre des catégories : temps passé sur la semaine, part du temps total, événements à venir, tâches et participants. `totalMinutes` est le total de la semaine, toutes catégories confondues. Sert au dashboard et à la page Catégories.",
    auth: true,
    params: workspaceParamsSchema,
    query: paginationQuerySchema,
    ok: {
      description: "Statistiques par catégorie",
      schema: paginated({
        categoryStats: arrayOf("CategoryStats"),
        totalMinutes: { type: "integer", description: "Minutes d'événements de la semaine, toutes catégories" },
        week: {
          type: "object",
          properties: {
            start: { type: "string", format: "date-time" },
            end: { type: "string", format: "date-time" },
            days: { type: "array", items: { type: "string", format: "date" } },
          },
          required: ["start", "end", "days"],
        },
      }),
    },
    errors: [404],
  },

  {
    method: "get",
    path: "/invitations/:token",
    tag: "Lien d'invitation",
    summary: "Aperçu d'une invitation",
    description:
      "Public : le token vient du lien reçu par email. Renvoie le statut pour afficher le bon message (en attente, acceptée, refusée, annulée, expirée).",
    params: invitationTokenParamsSchema,
    ok: {
      description: "Invitation",
      schema: success({ invitation: ref("ReceivedInvitation") }),
    },
    errors: [404],
  },
  {
    method: "post",
    path: "/invitations/:token/accept",
    tag: "Lien d'invitation",
    summary: "Accepter via le lien",
    description: "Connecté avec l'adresse invitée, vérifiée.",
    auth: true,
    params: invitationTokenParamsSchema,
    ok: {
      description: "Je rejoins l'espace",
      schema: success({ workspace: ref("Workspace") }),
    },
    errors: [403, 404, 409, 410],
  },
  {
    method: "post",
    path: "/invitations/:token/decline",
    tag: "Lien d'invitation",
    summary: "Refuser via le lien",
    description: "Public : possible sans compte.",
    params: invitationTokenParamsSchema,
    ok: {
      description: "Invitation refusée",
      schema: success({ invitation: ref("ReceivedInvitation") }),
    },
    errors: [404, 409, 410],
  },

  {
    method: "get",
    path: "/workspaces/:workspaceId/conversations",
    tag: "Messagerie",
    summary: "Lister mes conversations",
    auth: true,
    params: workspaceParamsSchema,
    query: conversationListQuerySchema,
    ok: {
      description: "Conversations dont je suis membre",
      schema: success({ conversations: arrayOf("Conversation") }),
    },
    errors: [404],
  },
  {
    method: "post",
    path: "/workspaces/:workspaceId/conversations",
    tag: "Messagerie",
    summary: "Démarrer une conversation",
    description:
      "`direct` : un seul autre membre, sans nom. Si la conversation existe déjà, elle est renvoyée avec `200` au lieu de `201`. `group` : un nom est requis, 100 membres maximum.",
    auth: true,
    params: workspaceParamsSchema,
    body: createConversationSchema,
    ok: {
      status: 201,
      description: "Conversation créée (200 si le message direct existait déjà)",
      schema: success({ conversation: ref("Conversation") }),
    },
    errors: [404],
  },
  {
    method: "get",
    path: "/workspaces/:workspaceId/conversations/:conversationId",
    tag: "Messagerie",
    summary: "Détail d'une conversation",
    auth: true,
    params: conversationParamsSchema,
    ok: {
      description: "Conversation",
      schema: success({ conversation: ref("Conversation") }),
    },
    errors: [404],
  },
  {
    method: "patch",
    path: "/workspaces/:workspaceId/conversations/:conversationId",
    tag: "Messagerie",
    summary: "Modifier un groupe",
    description:
      "Nom, description et couleur. Réservé à la personne qui a créé le groupe, à l'owner et aux admins de l'espace.",
    auth: true,
    params: conversationParamsSchema,
    body: updateConversationSchema,
    ok: {
      description: "Groupe modifié",
      schema: success({ conversation: ref("Conversation") }),
    },
    errors: [400, 403, 404],
  },
  {
    method: "put",
    path: "/workspaces/:workspaceId/conversations/:conversationId/image",
    tag: "Messagerie",
    summary: "Changer l'image d'un groupe",
    auth: true,
    params: conversationParamsSchema,
    file: "image",
    ok: {
      description: "Image enregistrée",
      schema: success({ conversation: ref("Conversation") }),
    },
    errors: [400, 403, 404, 413, 502],
  },
  {
    method: "delete",
    path: "/workspaces/:workspaceId/conversations/:conversationId/image",
    tag: "Messagerie",
    summary: "Retirer l'image d'un groupe",
    auth: true,
    params: conversationParamsSchema,
    ok: {
      description: "Image retirée",
      schema: success({ conversation: ref("Conversation") }),
    },
    errors: [400, 403, 404],
  },
  {
    method: "post",
    path: "/workspaces/:workspaceId/conversations/:conversationId/members",
    tag: "Messagerie",
    summary: "Ajouter des membres à un groupe",
    description: "Les personnes ajoutées doivent être membres de l'espace.",
    auth: true,
    params: conversationParamsSchema,
    body: addMembersSchema,
    ok: {
      description: "Groupe mis à jour",
      schema: success({ conversation: ref("Conversation") }),
    },
    errors: [400, 403, 404],
  },
  {
    method: "delete",
    path: "/workspaces/:workspaceId/conversations/:conversationId/members/:memberId",
    tag: "Messagerie",
    summary: "Retirer un membre ou quitter un groupe",
    description:
      "Avec son propre id, on quitte le groupe. Retirer quelqu'un d'autre est réservé à la personne qui a créé le groupe, à l'owner et aux admins.",
    auth: true,
    params: conversationMemberParamsSchema,
    ok: { status: 204, description: "Membre retiré" },
    errors: [400, 403, 404],
  },
  {
    method: "put",
    path: "/workspaces/:workspaceId/conversations/:conversationId/pin",
    tag: "Messagerie",
    summary: "Épingler ou désépingler",
    description: "L'épinglage est personnel : il ne change rien pour les autres membres.",
    auth: true,
    params: conversationParamsSchema,
    body: pinSchema,
    ok: {
      description: "État d'épinglage",
      schema: success({
        conversationId: { type: "string", format: "uuid" },
        pinned: { type: "boolean" },
      }),
    },
    errors: [404],
  },
  {
    method: "post",
    path: "/workspaces/:workspaceId/conversations/:conversationId/read",
    tag: "Messagerie",
    summary: "Marquer comme lue",
    auth: true,
    params: conversationParamsSchema,
    ok: {
      description: "Date de lecture enregistrée",
      schema: success({
        read: {
          type: "object",
          properties: {
            conversationId: { type: "string", format: "uuid" },
            userId: { type: "string", format: "uuid" },
            readAt: { type: "string", format: "date-time" },
          },
        },
      }),
    },
    errors: [404],
  },
  {
    method: "get",
    path: "/workspaces/:workspaceId/conversations/:conversationId/messages",
    tag: "Messagerie",
    summary: "Lister les messages",
    description:
      "Du plus ancien au plus récent. Pour charger les messages précédents, renvoyez `nextCursor` dans `before`.",
    auth: true,
    params: conversationParamsSchema,
    query: messageListQuerySchema,
    ok: {
      description: "Page de messages",
      schema: success({
        messages: arrayOf("Message"),
        nextCursor: { type: ["string", "null"], format: "uuid" },
      }),
    },
    errors: [404],
  },
  {
    method: "post",
    path: "/workspaces/:workspaceId/conversations/:conversationId/messages",
    tag: "Messagerie",
    summary: "Envoyer un message",
    description:
      "Un texte, des pièces jointes déjà envoyées (`attachmentIds`), ou les deux. `clientId` est renvoyé dans l'événement `message:new` pour remplacer le message optimiste du front. 60 messages par minute.",
    auth: true,
    params: conversationParamsSchema,
    body: sendMessageSchema,
    ok: {
      status: 201,
      description: "Message envoyé",
      schema: success({ message: ref("Message") }),
    },
    errors: [404],
  },
  {
    method: "delete",
    path: "/workspaces/:workspaceId/conversations/:conversationId/messages/:messageId",
    tag: "Messagerie",
    summary: "Supprimer un message",
    description: "Seul l'auteur peut supprimer son message.",
    auth: true,
    params: messageParamsSchema,
    ok: { status: 204, description: "Message supprimé" },
    errors: [403, 404],
  },
  {
    method: "get",
    path: "/workspaces/:workspaceId/conversations/:conversationId/attachments",
    tag: "Messagerie",
    summary: "Lister les pièces jointes",
    description: "Pour l'onglet « Fichiers » d'une conversation, du plus récent au plus ancien.",
    auth: true,
    params: conversationParamsSchema,
    query: attachmentListQuerySchema,
    ok: {
      description: "Page de pièces jointes",
      schema: success({
        attachments: {
          type: "array",
          items: {
            allOf: [
              ref("Attachment"),
              {
                type: "object",
                properties: { messageId: { type: "string", format: "uuid" } },
              },
            ],
          },
        },
        nextCursor: { type: ["string", "null"], format: "uuid" },
      }),
    },
    errors: [404],
  },
  {
    method: "post",
    path: "/workspaces/:workspaceId/conversations/:conversationId/attachments",
    tag: "Messagerie",
    summary: "Envoyer des pièces jointes",
    description:
      "Première étape de l'envoi d'un fichier : renvoie des `id` à passer ensuite dans `attachmentIds` du message. 5 fichiers maximum ; images et audios 10 Mo, autres fichiers 20 Mo. 100 envois par heure.",
    auth: true,
    params: conversationParamsSchema,
    upload: {
      field: "files",
      description: "Images, audios, PDF ou documents (5 fichiers maximum)",
      extra: {
        duration: { type: "number", description: "Durée d'un message vocal, en secondes" },
        waveform: {
          type: "string",
          description: "Forme d'onde d'un message vocal : tableau JSON de 128 nombres entre 0 et 1",
        },
      },
    },
    ok: {
      status: 201,
      description: "Pièces jointes enregistrées",
      schema: success({ attachments: arrayOf("Attachment") }),
    },
    errors: [404, 413, 502],
  },

  {
    method: "get",
    path: "/users/me/notifications",
    tag: "Notifications",
    summary: "Lister mes notifications",
    description:
      "Les plus récentes d'abord. `counts` donne le nombre total par filtre pour les badges. Pour la page suivante, renvoyez `nextCursor` dans `before`.",
    auth: true,
    query: notificationListQuerySchema,
    ok: {
      description: "Page de notifications",
      schema: success({
        notifications: arrayOf("Notification"),
        counts: {
          type: "object",
          properties: {
            all: { type: "integer" },
            unread: { type: "integer" },
            archived: { type: "integer" },
          },
        },
        nextCursor: { type: ["string", "null"], format: "uuid" },
      }),
    },
  },
  {
    method: "post",
    path: "/users/me/notifications/read-all",
    tag: "Notifications",
    summary: "Tout marquer comme lu",
    description: "Dans tous les espaces, ou seulement dans `workspaceId`.",
    auth: true,
    body: readAllSchema,
    ok: {
      description: "Notifications marquées",
      schema: success({
        updated: { type: "integer" },
        readAt: { type: "string", format: "date-time" },
      }),
    },
  },
  {
    method: "patch",
    path: "/users/me/notifications/:notificationId",
    tag: "Notifications",
    summary: "Lire ou archiver une notification",
    auth: true,
    params: notificationParamsSchema,
    body: updateNotificationSchema,
    ok: {
      description: "Notification mise à jour",
      schema: success({ notification: ref("Notification") }),
    },
    errors: [404],
  },

  {
    method: "get",
    path: "/users/me/push/config",
    tag: "Notifications push",
    summary: "Configuration Web Push",
    description: "La clé publique VAPID à passer à `pushManager.subscribe()`.",
    auth: true,
    ok: {
      description: "Configuration",
      schema: success({
        enabled: { type: "boolean" },
        publicKey: { type: ["string", "null"] },
      }),
    },
  },
  {
    method: "post",
    path: "/users/me/push/subscriptions",
    tag: "Notifications push",
    summary: "Abonner ce navigateur",
    description:
      "Envoyez l'objet `PushSubscription` du navigateur (`subscription.toJSON()`). 10 navigateurs maximum par compte : le plus ancien est remplacé.",
    auth: true,
    body: pushSubscriptionSchema,
    ok: {
      status: 201,
      description: "Navigateur abonné",
      schema: success({
        subscription: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            createdAt: { type: "string", format: "date-time" },
          },
        },
        notifyPush: { type: "boolean", description: "Préférence `notifyPush` du compte" },
      }),
    },
  },
  {
    method: "delete",
    path: "/users/me/push/subscriptions",
    tag: "Notifications push",
    summary: "Désabonner ce navigateur",
    auth: true,
    body: pushUnsubscribeSchema,
    ok: { status: 204, description: "Navigateur désabonné" },
  },

  {
    method: "get",
    path: "/integrations",
    tag: "Intégrations",
    summary: "État des intégrations",
    auth: true,
    ok: {
      description: "État de Google Agenda et d'Outlook Calendar",
      schema: success({ google: ref("CalendarIntegration"), outlook: ref("CalendarIntegration") }),
    },
  },
  {
    method: "post",
    path: "/integrations/google/connect",
    tag: "Intégrations",
    summary: "Connecter Google Agenda",
    description:
      "Renvoie l'URL de consentement Google : redirigez le navigateur dessus (`window.location`). À la fin, Google renvoie vers `/settings/integrations?google=connected` du front, ou `?google=error&reason=…` (`denied`, `expired`, `invalid_state`, `missing_scopes`, `failed`).",
    auth: true,
    ok: {
      description: "URL de consentement",
      schema: success({ url: { type: "string", format: "uri" } }),
    },
    errors: [503],
  },
  {
    method: "patch",
    path: "/integrations/google/calendars",
    tag: "Intégrations",
    summary: "Choisir les agendas importés",
    auth: true,
    body: calendarSelectionSchema,
    ok: {
      description: "État mis à jour",
      schema: success({ google: ref("CalendarIntegration"), outlook: ref("CalendarIntegration") }),
    },
    errors: [404],
  },
  {
    method: "post",
    path: "/integrations/google/sync",
    tag: "Intégrations",
    summary: "Synchroniser maintenant",
    description:
      "Lance une synchronisation en arrière-plan ; suivez `syncing` et `lastSyncedAt` avec `GET /integrations`. 6 appels par 10 minutes.",
    auth: true,
    ok: {
      status: 202,
      description: "Synchronisation lancée",
      schema: success({ started: { const: true } }),
    },
    errors: [404, 409],
  },
  {
    method: "delete",
    path: "/integrations/google",
    tag: "Intégrations",
    summary: "Déconnecter Google Agenda",
    description:
      "Révoque l'accès Google et supprime les événements importés. Avec `removeCalendar=true` (par défaut), l'agenda « Avenoir » est aussi supprimé du compte Google.",
    auth: true,
    query: disconnectQuerySchema,
    ok: { status: 204, description: "Intégration supprimée" },
  },
  {
    method: "post",
    path: "/integrations/outlook/calendar/connect",
    tag: "Intégrations",
    summary: "Connecter Outlook Calendar",
    description:
      "Comptes Microsoft pro (Microsoft 365) et perso (Outlook.com, Hotmail). Renvoie l'URL de consentement Microsoft : redirigez le navigateur dessus (`window.location`). À la fin, Microsoft renvoie vers `/settings/integrations?outlookCalendar=connected` du front, ou `?outlookCalendar=error&reason=…` (`denied`, `expired`, `invalid_state`, `missing_scopes`, `failed`). Indépendant des comptes mail : connecter l'agenda n'ajoute pas de boîte mail.",
    auth: true,
    ok: {
      description: "URL de consentement",
      schema: success({ url: { type: "string", format: "uri" } }),
    },
    errors: [503],
  },
  {
    method: "patch",
    path: "/integrations/outlook/calendar/calendars",
    tag: "Intégrations",
    summary: "Choisir les agendas Outlook importés",
    auth: true,
    body: calendarSelectionSchema,
    ok: {
      description: "État mis à jour",
      schema: success({ google: ref("CalendarIntegration"), outlook: ref("CalendarIntegration") }),
    },
    errors: [404],
  },
  {
    method: "post",
    path: "/integrations/outlook/calendar/sync",
    tag: "Intégrations",
    summary: "Synchroniser Outlook Calendar maintenant",
    description:
      "Lance une synchronisation en arrière-plan ; suivez `outlook.syncing` et `outlook.lastSyncedAt` avec `GET /integrations`. 6 appels par 10 minutes.",
    auth: true,
    ok: {
      status: 202,
      description: "Synchronisation lancée",
      schema: success({ started: { const: true } }),
    },
    errors: [404, 409],
  },
  {
    method: "delete",
    path: "/integrations/outlook/calendar",
    tag: "Intégrations",
    summary: "Déconnecter Outlook Calendar",
    description:
      "Supprime les événements importés et les jetons enregistrés. Avec `removeCalendar=true` (par défaut), l'agenda « Avenoir » est aussi supprimé du compte Microsoft. Les comptes mail Outlook ne sont pas touchés.",
    auth: true,
    query: disconnectQuerySchema,
    ok: { status: 204, description: "Intégration supprimée" },
  },
  {
    method: "post",
    path: "/integrations/outlook/connect",
    tag: "Intégrations",
    summary: "Connecter Outlook (mails)",
    description:
      "Ajoute un compte mail Microsoft (Microsoft 365 ou Outlook.com), ou reconnecte un compte déjà ajouté. Renvoie l'URL de consentement : redirigez le navigateur dessus (`window.location`). À la fin, Microsoft renvoie vers `/settings/integrations?outlook=connected&accountId=…` du front, ou `?outlook=error&reason=…` (`denied`, `expired`, `invalid_state`, `missing_scopes`, `too_many_accounts`, `already_connected`, `failed`). 5 comptes mail au plus par utilisateur.",
    auth: true,
    ok: {
      description: "URL de consentement",
      schema: success({ url: { type: "string", format: "uri" } }),
    },
    errors: [409, 503],
  },
  {
    method: "post",
    path: "/integrations/google/mail/connect",
    tag: "Intégrations",
    summary: "Connecter Gmail",
    description:
      "Ajoute un compte Gmail ou Google Workspace par OAuth Google, sans mot de passe d'application ; les mails passent ensuite par IMAP et SMTP avec un jeton (XOAUTH2). Renvoie l'URL de consentement : redirigez le navigateur dessus. À la fin, Google renvoie vers `/settings/integrations?gmail=connected&accountId=…` du front, ou `?gmail=error&reason=…` (`denied`, `expired`, `invalid_state`, `missing_scopes`, `too_many_accounts`, `already_connected`, `failed`). `503` tant que le serveur ne l'a pas activé : utilisez alors la connexion par mot de passe d'application proposée par `POST /users/me/mail/discover`.",
    auth: true,
    ok: {
      description: "URL de consentement",
      schema: success({ url: { type: "string", format: "uri" } }),
    },
    errors: [409, 503],
  },
  {
    method: "post",
    path: "/integrations/outlook/webhook",
    tag: "Intégrations",
    summary: "Notifications Microsoft Graph",
    description:
      "Appelée par Microsoft Graph, pas par le front. Avec `?validationToken=…`, renvoie le token en `text/plain` (validation de l'abonnement). Sinon, accepte les notifications de changement et répond `202` tout de suite.",
    ok: { status: 202, description: "Notifications acceptées" },
  },
  {
    method: "post",
    path: "/users/me/mail/discover",
    tag: "Mails",
    summary: "Détecter la configuration d'une adresse",
    description:
      "Première étape de l'ajout d'un compte, comme dans Thunderbird. À partir de l'adresse, le serveur cherche où est hébergée la boîte : domaines connus, enregistrements MX (Microsoft 365, Google Workspace), autoconfig du domaine, base de Thunderbird, enregistrements SRV, puis supposition. `method: oauth` : connectez avec le bouton du fournisseur. `method: password` : demandez le mot de passe et affichez les serveurs trouvés, modifiables. `422` si aucun serveur n'est trouvé : proposez la configuration manuelle. 30 appels par 10 minutes.",
    auth: true,
    body: mailDiscoverSchema,
    ok: { description: "Configuration trouvée", schema: success({ discovery: ref("MailDiscovery") }) },
  },
  {
    method: "get",
    path: "/users/me/mail/accounts",
    tag: "Mails",
    summary: "Lister les comptes mail",
    description:
      "Comptes connectés par l'utilisateur, du plus ancien au plus récent. `providers` indique les types de comptes que le serveur sait connecter.",
    auth: true,
    ok: {
      description: "Comptes mail",
      schema: success({
        accounts: arrayOf("MailAccount"),
        maxAccounts: { type: "integer" },
        providers: {
          type: "object",
          additionalProperties: { type: "object", properties: { available: { type: "boolean" } } },
        },
      }),
    },
  },
  {
    method: "get",
    path: "/mail/logos/:domain",
    tag: "Mails",
    summary: "Logo d'un expéditeur",
    description:
      "Route publique, utilisée par les URL `senderLogo` des mails : à mettre directement dans un `<img>`. Renvoie le logo officiel de la marque (BIMI, celui qu'affiche Gmail) ou, à défaut, l'icône de son site, en PNG, JPEG, GIF, WebP, ICO ou SVG. Seuls les domaines déjà vus dans les mails d'un utilisateur sont servis. `404` sans logo trouvé : affichez les initiales de l'expéditeur. Le premier appel pour un domaine peut prendre quelques secondes, les suivants sortent du cache.",
    params: mailLogoParamsSchema,
    ok: { description: "Image du logo" },
    errors: [404, 429],
  },
  {
    method: "get",
    path: "/users/me/mail/trusted-senders",
    tag: "Mails",
    summary: "Expéditeurs de confiance",
    description:
      "Les adresses dont les images distantes s'affichent toujours, sur tous les comptes mail et tous les appareils de l'utilisateur.",
    auth: true,
    ok: {
      description: "Expéditeurs de confiance",
      schema: success({
        senders: {
          type: "array",
          items: {
            type: "object",
            properties: { email: { type: "string" }, createdAt: { type: "string", format: "date-time" } },
            required: ["email", "createdAt"],
          },
        },
      }),
    },
  },
  {
    method: "post",
    path: "/users/me/mail/trusted-senders",
    tag: "Mails",
    summary: "Toujours afficher les images d'un expéditeur",
    description:
      "Ajoute l'adresse aux expéditeurs de confiance (casse ignorée) : ses mails s'ouvrent ensuite avec leurs images distantes, sans `images=true`, sur tous les comptes. Rechargez le mail ouvert pour les voir. Sans effet si l'adresse y est déjà. `422` au-delà de 1 000 adresses.",
    auth: true,
    body: mailTrustSenderSchema,
    ok: {
      description: "Expéditeur ajouté",
      schema: success({ email: { type: "string" }, trusted: { type: "boolean" } }),
    },
    errors: [422],
  },
  {
    method: "delete",
    path: "/users/me/mail/trusted-senders/:email",
    tag: "Mails",
    summary: "Ne plus afficher automatiquement les images d'un expéditeur",
    auth: true,
    params: mailTrustedSenderParamsSchema,
    ok: { status: 204, description: "Expéditeur retiré" },
    errors: [422],
  },
  {
    method: "get",
    path: "/users/me/mail/inbox",
    tag: "Mails",
    summary: "Boîte de réception unifiée",
    description:
      "Les boîtes de réception de tous les comptes, fusionnées du plus récent au plus ancien. Chaque mail porte son `accountId` : ouvrez-le, répondez ou déplacez-le avec les routes du compte. Passez `nextCursor` dans `cursor` pour la page suivante. Un compte qui ne répond pas n'empêche pas les autres : il apparaît dans `errors` (un compte dont l'accès a été retiré passe aussi en `revoked`). Pas de recherche ici : elle se fait par compte.",
    auth: true,
    query: mailUnifiedQuerySchema,
    ok: {
      description: "Mails de tous les comptes",
      schema: success({
        messages: arrayOf("UnifiedMail"),
        nextCursor: { type: ["string", "null"] },
        errors: {
          type: "array",
          items: {
            type: "object",
            properties: { accountId: { type: "string", format: "uuid" }, message: { type: "string" } },
            required: ["accountId", "message"],
          },
        },
      }),
    },
    errors: [422],
  },
  {
    method: "post",
    path: "/users/me/mail/accounts",
    tag: "Mails",
    summary: "Connecter un compte IMAP/SMTP",
    description:
      "Deuxième étape de l'ajout, après `POST /users/me/mail/discover` quand `method` vaut `password`. Le serveur se connecte réellement en IMAP puis en SMTP avant d'enregistrer le compte ; le mot de passe est chiffré et ne sera jamais renvoyé. `username` vaut l'adresse par défaut. Ports acceptés : IMAP 993 (`tls`) ou 143 (`starttls`), SMTP 465 (`tls`) ou 587 (`starttls`). `422` si la connexion échoue : le message dit quel serveur a refusé et pourquoi (mot de passe, mot de passe d'application exigé, serveur injoignable, certificat invalide). `409` si l'adresse est déjà connectée ou si la limite de comptes est atteinte. 10 essais par 15 minutes.",
    auth: true,
    body: mailCreateAccountSchema,
    ok: { status: 201, description: "Compte connecté", schema: success({ account: ref("MailAccount") }) },
    errors: [409, 422, 429],
  },
  {
    method: "patch",
    path: "/users/me/mail/accounts/:accountId",
    tag: "Mails",
    summary: "Modifier un compte mail",
    description:
      "`displayName` se modifie pour tous les comptes. Pour un compte `imap`, on peut aussi changer `username`, `password`, `imap` et `smtp` (préremplis depuis `settings`) : `password` est alors obligatoire et la connexion est testée avant l'enregistrement. C'est ainsi qu'on reconnecte un compte passé en `revoked`. 10 essais par 15 minutes.",
    auth: true,
    params: mailAccountParamsSchema,
    body: mailUpdateAccountSchema,
    ok: { description: "Compte modifié", schema: success({ account: ref("MailAccount") }) },
    errors: [404, 409, 422, 429],
  },
  {
    method: "delete",
    path: "/users/me/mail/accounts/:accountId",
    tag: "Mails",
    summary: "Retirer un compte mail",
    description:
      "Supprime les identifiants enregistrés et l'abonnement aux notifications. Les mails restent sur le serveur du fournisseur.",
    auth: true,
    params: mailAccountParamsSchema,
    ok: { status: 204, description: "Compte retiré" },
    errors: [404],
  },
  {
    method: "get",
    path: "/users/me/mail/accounts/:accountId/folders",
    tag: "Mails",
    summary: "Lister les dossiers",
    description: "Dossiers de premier niveau, ou sous-dossiers de `parentId`. Les dossiers standards viennent en premier.",
    auth: true,
    params: mailAccountParamsSchema,
    query: mailFoldersQuerySchema,
    ok: { description: "Dossiers", schema: success({ folders: arrayOf("MailFolder") }) },
    errors: [404, 409, 502, 503],
  },
  {
    method: "get",
    path: "/users/me/mail/accounts/:accountId/messages",
    tag: "Mails",
    summary: "Lister les mails d'un dossier",
    description:
      "Du plus récent au plus ancien. `folder` accepte un identifiant de dossier ou un nom standard (`inbox`, `drafts`, `sentitems`, `deleteditems`, `junkemail`, `archive`). Pour la page suivante, renvoyez `nextCursor` dans `cursor` (`null` à la fin). `search` cherche dans l'objet, le corps et les adresses ; il ne se combine pas avec `unread`.",
    auth: true,
    params: mailAccountParamsSchema,
    query: mailListQuerySchema,
    ok: {
      description: "Mails",
      schema: success({ messages: arrayOf("MailSummary"), nextCursor: { type: ["string", "null"] } }),
    },
    errors: [404, 409, 502, 503],
  },
  {
    method: "get",
    path: "/users/me/mail/accounts/:accountId/messages/:messageId",
    tag: "Mails",
    summary: "Lire un mail",
    description:
      "Le corps est du HTML nettoyé, avec les images intégrées déjà incluses. Les images distantes sont retirées sauf avec `images=true`. Lire un mail ne le marque pas comme lu : utilisez `PATCH`.",
    auth: true,
    params: mailParamsSchema,
    query: mailMessageQuerySchema,
    ok: { description: "Mail complet", schema: success({ message: ref("MailMessage") }) },
    errors: [404, 409, 502, 503],
  },
  {
    method: "get",
    path: "/users/me/mail/accounts/:accountId/messages/:messageId/thread",
    tag: "Mails",
    summary: "Lire une conversation",
    description:
      "Tous les mails de la conversation du mail donné, reçus et envoyés, du plus ancien au plus récent (30 au plus, les plus récents), le mail donné toujours inclus. Les brouillons sont exclus. Chaque mail a son propre `id` et `folderId` : il se marque, se déplace ou reçoit une réponse avec les routes habituelles. Gmail : la conversation de Gmail, cherchée dans « Tous les messages ». Outlook : `conversationId`. Autres boîtes IMAP : en-têtes `Message-ID`, `In-Reply-To` et `References`, dans le dossier du mail, la boîte de réception et « Envoyés ».",
    auth: true,
    params: mailParamsSchema,
    query: mailMessageQuerySchema,
    ok: { description: "Mails de la conversation", schema: success({ messages: arrayOf("MailMessage") }) },
    errors: [404, 409, 502, 503],
  },
  {
    method: "patch",
    path: "/users/me/mail/accounts/:accountId/messages/:messageId",
    tag: "Mails",
    summary: "Marquer, signaler ou déplacer un mail",
    auth: true,
    params: mailParamsSchema,
    body: mailUpdateSchema,
    ok: { description: "Mail mis à jour", schema: success({ message: ref("MailSummary") }) },
    errors: [404, 409, 502, 503],
  },
  {
    method: "delete",
    path: "/users/me/mail/accounts/:accountId/messages/:messageId",
    tag: "Mails",
    summary: "Supprimer un mail",
    description: "Déplace le mail dans « Éléments supprimés ». Avec `permanent=true`, il est supprimé définitivement.",
    auth: true,
    params: mailParamsSchema,
    query: mailDeleteQuerySchema,
    ok: { status: 204, description: "Mail supprimé" },
    errors: [404, 409, 502, 503],
  },
  {
    method: "get",
    path: "/users/me/mail/accounts/:accountId/messages/:messageId/attachments/:attachmentId",
    tag: "Mails",
    summary: "Télécharger une pièce jointe",
    description:
      "Renvoie le fichier brut avec `Content-Disposition: attachment`. Un mail joint est renvoyé au format `.eml`. Les liens OneDrive (`kind: reference`) ne se téléchargent pas.",
    auth: true,
    params: mailAttachmentParamsSchema,
    ok: { description: "Contenu du fichier" },
    errors: [404, 409, 502, 503],
  },
  {
    method: "post",
    path: "/users/me/mail/accounts/:accountId/messages",
    tag: "Mails",
    summary: "Envoyer un mail",
    description:
      "`multipart/form-data` : le champ `message` contient le JSON du mail, `files` les pièces jointes (facultatives). Le HTML envoyé est nettoyé. Le mail est enregistré dans « Éléments envoyés ».",
    auth: true,
    params: mailAccountParamsSchema,
    upload: {
      field: "files",
      description: "Pièces jointes : 10 au plus, 25 Mo au total",
      required: ["message"],
      extra: {
        message: { type: "string", contentMediaType: "application/json", contentSchema: toJson(mailSendSchema, "input") },
      },
    },
    ok: { status: 202, description: "Mail envoyé", schema: success({ sent: { const: true } }) },
    errors: [404, 409, 413, 502, 503],
  },
  {
    method: "post",
    path: "/users/me/mail/accounts/:accountId/messages/:messageId/reply",
    tag: "Mails",
    summary: "Répondre à un mail",
    description:
      "Même format que l'envoi. Le texte est ajouté au-dessus du message cité. `replyAll: true` répond à tous les destinataires.",
    auth: true,
    params: mailParamsSchema,
    upload: {
      field: "files",
      description: "Pièces jointes : 10 au plus, 25 Mo au total",
      required: ["message"],
      extra: {
        message: { type: "string", contentMediaType: "application/json", contentSchema: toJson(mailReplySchema, "input") },
      },
    },
    ok: { status: 202, description: "Réponse envoyée", schema: success({ sent: { const: true } }) },
    errors: [404, 409, 413, 502, 503],
  },
  {
    method: "post",
    path: "/users/me/mail/accounts/:accountId/messages/:messageId/forward",
    tag: "Mails",
    summary: "Transférer un mail",
    description: "Même format que l'envoi. Les pièces jointes d'origine sont conservées.",
    auth: true,
    params: mailParamsSchema,
    upload: {
      field: "files",
      description: "Pièces jointes : 10 au plus, 25 Mo au total",
      required: ["message"],
      extra: {
        message: { type: "string", contentMediaType: "application/json", contentSchema: toJson(mailForwardSchema, "input") },
      },
    },
    ok: { status: 202, description: "Mail transféré", schema: success({ sent: { const: true } }) },
    errors: [404, 409, 413, 502, 503],
  },
];

const buildPaths = () => {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of operations) {
    const path = toOpenApiPath(op.path);
    const params = [
      ...parameters(op.params, "path"),
      ...parameters(op.query, "query"),
    ];
    const description =
      op.description ?? OPERATION_DESCRIPTIONS[`${op.method.toUpperCase()} ${path}`];
    paths[path] ??= {};
    paths[path][op.method] = {
      tags: [op.tag],
      summary: op.summary,
      ...(description && { description }),
      ...(op.auth && { security: [{ bearerAuth: [] }] }),
      ...(params.length > 0 && { parameters: params }),
      ...(requestBody(op) && { requestBody: requestBody(op) }),
      responses: responses(op),
    };
  }
  return paths;
};

export const buildOpenApiDocument = () => ({
  openapi: "3.1.0",
  info: {
    title: "Avenoir API",
    version: "1.0.0",
    description: API_DESCRIPTION,
  },
  servers: [{ url: "/api/v1" }],
  tags: Object.entries(TAG_DESCRIPTIONS).map(([name, description]) => ({
    name,
    description,
  })),
  paths: buildPaths(),
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
    },
    schemas: Object.fromEntries(
      Object.entries(COMPONENTS).map(([name, schema]) => [
        name,
        { description: SCHEMA_DESCRIPTIONS[name], ...toJson(schema, "output") },
      ]),
    ),
  },
});
