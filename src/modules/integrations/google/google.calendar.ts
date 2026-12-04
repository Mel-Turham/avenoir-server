import { appUrl } from "@/config/env";
import { shiftDate, zonedDate } from "@/lib/zoned-date";
import type { CalendarIntegration } from "@/models";
import type {
  CalendarProvider,
  RemoteCalendar,
  RemoteEvent,
  RemoteInstant,
} from "@/modules/integrations/calendar/calendar.provider";
import {
  GoogleApiError,
  GoogleAuthRevokedError,
  googleApi,
  googleCalendarEnabled,
  revokeGoogleToken,
} from "@/modules/integrations/google/google.client";

type GoogleCalendarEntry = {
  id: string;
  summary?: string;
  summaryOverride?: string;
  backgroundColor?: string;
  primary?: boolean;
  deleted?: boolean;
};

type GoogleDate = { date?: string; dateTime?: string };

type GoogleEvent = {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  eventType?: string;
  start?: GoogleDate;
  end?: GoogleDate;
  attendees?: { self?: boolean; responseStatus?: string }[];
};

type Page<T> = { items?: T[]; nextPageToken?: string };

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const safeLink = (value: string | undefined) => {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && /(^|\.)google\.com$/.test(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
};

const toInstant = (value: GoogleDate | undefined): RemoteInstant | null => {
  if (value?.dateTime) return { at: new Date(value.dateTime) };
  if (value?.date && ISO_DATE.test(value.date)) return { date: value.date };
  return null;
};

const toRemoteEvent = (event: GoogleEvent): RemoteEvent | null => {
  if (event.status === "cancelled" || event.eventType === "workingLocation") return null;
  if (event.attendees?.some((a) => a.self && a.responseStatus === "declined")) return null;
  const start = toInstant(event.start);
  const end = toInstant(event.end);
  if (!start || !end) return null;
  return {
    externalId: event.id,
    title: event.summary ?? null,
    description: event.description ?? null,
    location: event.location ?? null,
    start,
    end,
    tentative: event.status === "tentative",
    url: safeLink(event.htmlLink),
  };
};

const isGone = (err: unknown) => err instanceof GoogleApiError && (err.status === 404 || err.status === 410);

const eventsPath = (calendarId: string) => `/calendars/${encodeURIComponent(calendarId)}/events`;

export const googleCalendarProvider: CalendarProvider = {
  name: "google",
  label: "Google Calendar",
  category: {
    id: "google-calendar",
    name: "Google Calendar",
    description: "Événements importés depuis Google Calendar",
    color: "blue",
  },
  enabled: () => googleCalendarEnabled,

  listCalendars: async (integration) => {
    const entries: GoogleCalendarEntry[] = [];
    let pageToken: string | undefined;
    do {
      const page = await googleApi<Page<GoogleCalendarEntry>>(integration, "/users/me/calendarList", {
        query: { maxResults: "250", pageToken },
      });
      entries.push(...(page.items ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken && entries.length < 500);
    return entries
      .filter((c) => !c.deleted)
      .map(
        (c): RemoteCalendar => ({
          externalId: c.id,
          name: c.summaryOverride ?? c.summary ?? c.id,
          color: c.backgroundColor && HEX_COLOR.test(c.backgroundColor) ? c.backgroundColor : null,
          primary: c.primary === true,
        }),
      );
  },

  listEvents: async (integration, calendarId, { from, to, maxEvents }) => {
    const fetched: GoogleEvent[] = [];
    let pageToken: string | undefined;
    do {
      const page = await googleApi<Page<GoogleEvent>>(integration, eventsPath(calendarId), {
        query: {
          singleEvents: "true",
          orderBy: "startTime",
          timeMin: from.toISOString(),
          timeMax: to.toISOString(),
          maxResults: "250",
          pageToken,
        },
      });
      fetched.push(...(page.items ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken && fetched.length < maxEvents);
    return {
      events: fetched.flatMap((e) => {
        const event = toRemoteEvent(e);
        return event ? [event] : [];
      }),
      complete: !pageToken,
    };
  },

  exportCalendarExists: async (integration, calendarId) => {
    try {
      await googleApi(integration, `/calendars/${encodeURIComponent(calendarId)}`);
      return true;
    } catch (err) {
      if (isGone(err)) return false;
      throw err;
    }
  },

  createExportCalendar: async (integration, timeZone) => {
    const created = await googleApi<{ id: string }>(integration, "/calendars", {
      method: "POST",
      body: {
        summary: "Avenoir",
        description: "Vos événements Avenoir, synchronisés automatiquement. Les modifications se font dans Avenoir.",
        timeZone,
      },
    });
    return created.id;
  },

  deleteExportCalendar: async (integration, calendarId) => {
    await googleApi(integration, `/calendars/${encodeURIComponent(calendarId)}`, { method: "DELETE" });
  },

  exportBody: (event, { timezone, reminderMinutes }) => ({
    summary: event.title,
    description: [event.description, `${event.workspace} · Avenoir`].filter(Boolean).join("\n\n"),
    ...(event.location ? { location: event.location } : {}),
    start: event.allDay ? { date: zonedDate(event.startAt, timezone) } : { dateTime: event.startAt.toISOString() },
    end: event.allDay
      ? { date: shiftDate(zonedDate(event.endAt, timezone), 1) }
      : { dateTime: event.endAt.toISOString() },
    status: event.status === "tentative" ? "tentative" : "confirmed",
    extendedProperties: { private: { avenoirEventId: event.id } },
    reminders:
      reminderMinutes > 0
        ? { useDefault: false, overrides: [{ method: "popup", minutes: Math.min(reminderMinutes, 40320) }] }
        : { useDefault: false },
    source: { title: "Avenoir", url: `${appUrl}/calendar` },
  }),

  createEvent: async (integration, calendarId, body) => {
    const created = await googleApi<{ id: string }>(integration, eventsPath(calendarId), { method: "POST", body });
    return created.id;
  },

  updateEvent: async (integration, calendarId, externalId, body) => {
    try {
      await googleApi(integration, `${eventsPath(calendarId)}/${encodeURIComponent(externalId)}`, {
        method: "PUT",
        body,
      });
      return true;
    } catch (err) {
      if (isGone(err)) return false;
      throw err;
    }
  },

  deleteEvent: async (integration, calendarId, externalId) => {
    try {
      await googleApi(integration, `${eventsPath(calendarId)}/${encodeURIComponent(externalId)}`, {
        method: "DELETE",
      });
    } catch (err) {
      if (!isGone(err)) throw err;
    }
  },

  classifyError: (err) => {
    if (err instanceof GoogleAuthRevokedError) return "revoked";
    if (
      err instanceof GoogleApiError &&
      err.status === 403 &&
      err.reason !== "rateLimitExceeded" &&
      err.reason !== "userRateLimitExceeded"
    ) {
      return "forbidden";
    }
    return "other";
  },

  revoke: (integration: CalendarIntegration) => revokeGoogleToken(integration),
};
