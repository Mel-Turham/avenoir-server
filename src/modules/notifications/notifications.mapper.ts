import type { Notification, NotificationKind, NotificationPayload } from "@/models";

export const toNotification = (notification: Notification) => ({
  id: notification.id,
  workspaceId: notification.workspaceId,
  ...(notification.actorId ? { actorId: notification.actorId } : {}),
  createdAt: notification.createdAt,
  readAt: notification.readAt,
  archivedAt: notification.archivedAt,
  payload: notification.payload,
});

export type NotificationView = ReturnType<typeof toNotification>;

const LABELS: Record<NotificationKind, string> = {
  invitation: "Invitation",
  member_joined: "Nouveau membre",
  task_reminder: "Rappel",
  message: "Message",
  task_assigned: "Tâche assignée",
  task_completed: "Tâche terminée",
  group_added: "Nouveau groupe",
};

const ROLE_LABELS = { owner: "propriétaire", admin: "admin", member: "membre" } as const;

const truncate = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;

const relativeDue = (iso: string, now: Date) => {
  const minutes = Math.round((Date.parse(iso) - now.getTime()) / 60_000);
  const abs = Math.abs(minutes);
  const amount =
    abs < 60
      ? `${Math.max(abs, 1)} minute${abs > 1 ? "s" : ""}`
      : abs < 60 * 24
        ? `${Math.round(abs / 60)} heure${Math.round(abs / 60) > 1 ? "s" : ""}`
        : `${Math.round(abs / 1440)} jour${Math.round(abs / 1440) > 1 ? "s" : ""}`;
  return minutes >= 0 ? `dans ${amount}` : `il y a ${amount}`;
};

export const notificationText = (
  payload: NotificationPayload,
  actorName: string | null,
  workspaceName: string | null,
  now = new Date(),
) => {
  const who = actorName ?? "Quelqu’un";
  const title = LABELS[payload.kind];
  switch (payload.kind) {
    case "invitation":
      return {
        title,
        body: `${who} vous invite à rejoindre ${payload.workspaceName} en tant que ${ROLE_LABELS[payload.role]}`,
      };
    case "member_joined":
      return {
        title,
        body: `${who} a rejoint ${workspaceName ?? "l’espace"} en tant que ${ROLE_LABELS[payload.role]}`,
      };
    case "task_reminder":
      return { title, body: `${payload.taskTitle} arrive à échéance ${relativeDue(payload.dueAt, now)}` };
    case "message":
      return {
        title: payload.conversationName ? `${who} · ${payload.conversationName}` : who,
        body:
          payload.count > 1
            ? `${payload.count} nouveaux messages · ${truncate(payload.preview, 120)}`
            : truncate(payload.preview, 140),
      };
    case "task_assigned":
      return { title, body: `${who} vous a assigné ${payload.taskTitle}` };
    case "task_completed":
      return { title, body: `${who} a terminé ${payload.taskTitle}` };
    case "group_added":
      return { title, body: `${who} vous a ajouté au groupe ${payload.conversationName}` };
  }
};

export const notificationUrl = (notification: Pick<Notification, "id" | "workspaceId" | "payload">) => {
  const { payload, workspaceId } = notification;
  const params = new URLSearchParams({ workspace: workspaceId, notification: notification.id });
  switch (payload.kind) {
    case "invitation":
      return `/dashboard?${params}`;
    case "message":
    case "group_added":
      params.set("conversation", payload.conversationId);
      return `/chat?${params}`;
    case "member_joined":
      return `/team?${params}`;
    default:
      params.set("task", payload.taskId);
      return `/tasks?${params}`;
  }
};

export const notificationTag = (notification: Pick<Notification, "id" | "payload">) => {
  const { payload } = notification;
  if (payload.kind === "message") return `message-${payload.conversationId}`;
  if ("taskId" in payload) return `${payload.kind}-${payload.taskId}`;
  return `notification-${notification.id}`;
};
