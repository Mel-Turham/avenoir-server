import type { CalendarIntegration } from "@/models";

export type CalendarProviderName = "google" | "outlook";

export type RemoteCalendar = {
  externalId: string;
  name: string;
  color: string | null;
  primary: boolean;
};

export type RemoteInstant = { date: string } | { at: Date };

export type RemoteEvent = {
  externalId: string;
  title: string | null;
  description: string | null;
  location: string | null;
  start: RemoteInstant;
  end: RemoteInstant;
  tentative: boolean;
  url: string | null;
};

export type ExportedEvent = {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  status: string;
  workspace: string;
};

export type ExportContext = { timezone: string; reminderMinutes: number };

export type CalendarFailure = "revoked" | "forbidden" | "other";

export type CalendarProvider = {
  name: CalendarProviderName;
  label: string;
  category: { id: string; name: string; description: string; color: "blue" | "purple" };
  enabled: () => boolean;
  listCalendars: (integration: CalendarIntegration) => Promise<RemoteCalendar[]>;
  listEvents: (
    integration: CalendarIntegration,
    calendarId: string,
    range: { from: Date; to: Date; maxEvents: number },
  ) => Promise<{ events: RemoteEvent[]; complete: boolean }>;
  exportCalendarExists: (integration: CalendarIntegration, calendarId: string) => Promise<boolean>;
  createExportCalendar: (integration: CalendarIntegration, timeZone: string) => Promise<string>;
  deleteExportCalendar: (integration: CalendarIntegration, calendarId: string) => Promise<void>;
  exportBody: (event: ExportedEvent, context: ExportContext) => Record<string, unknown>;
  createEvent: (integration: CalendarIntegration, calendarId: string, body: Record<string, unknown>) => Promise<string>;
  updateEvent: (
    integration: CalendarIntegration,
    calendarId: string,
    externalId: string,
    body: Record<string, unknown>,
  ) => Promise<boolean>;
  deleteEvent: (integration: CalendarIntegration, calendarId: string, externalId: string) => Promise<void>;
  classifyError: (err: unknown) => CalendarFailure;
  revoke: (integration: CalendarIntegration) => Promise<void>;
};
