import type { User, UserSettings } from "@/models";

const getInitials = (name: string | null, email: string) => {
  const source = name?.trim() || email.split("@")[0] || "";
  const parts = source.split(/[\s._-]+/).filter(Boolean);
  const letters =
    parts.length >= 2
      ? `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`
      : source.slice(0, 2);
  return letters.toUpperCase();
};

// Forme publique d'un utilisateur, alignée sur `Member` du frontend.
// `role` et `department` dépendent du workspace : ils viendront du membership.
export const toPublicUser = (user: User) => ({
  id: user.id,
  email: user.email,
  emailVerified: user.emailVerified,
  name: user.name,
  username: user.username,
  userAvatar: user.userAvatar,
  initials: getInitials(user.name, user.email),
  phone: user.phone,
  location: user.location,
  color: user.color,
  status: user.status,
  workHours: [user.workStartHour, user.workEndHour] as [number, number],
  timezone: user.timezone,
  hasPassword: user.passwordHash !== null,
  hasGoogle: user.googleId !== null,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

export type PublicUser = ReturnType<typeof toPublicUser>;

export const toPublicSettings = (settings: UserSettings) => ({
  accentColor: settings.accentColor,
  weekStartsOn: settings.weekStartsOn as 0 | 1,
  weekendDays: settings.weekendDays,
  defaultView: settings.defaultView,
  dayStartHour: settings.dayStartHour,
  defaultEventMinutes: settings.defaultEventMinutes,
  timeFormat: settings.timeFormat,
  showWeekends: settings.showWeekends,
  notifyEmail: settings.notifyEmail,
  notifyPush: settings.notifyPush,
  reminderMinutes: settings.reminderMinutes,
});
