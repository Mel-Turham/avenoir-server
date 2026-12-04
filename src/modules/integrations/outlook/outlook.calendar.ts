import { shiftDate, zonedDate } from "@/lib/zoned-date";
import type {
  CalendarProvider,
  RemoteCalendar,
  RemoteEvent,
  RemoteInstant,
} from "@/modules/integrations/calendar/calendar.provider";
import {
  graphApi,
  OutlookApiError,
  OutlookAuthRevokedError,
  outlookCalendarEnabled,
} from "@/modules/mail/providers/outlook/outlook.client";

type GraphPage<T> = { value?: T[]; "@odata.nextLink"?: string };

type GraphCalendar = { id: string; name?: string; hexColor?: string; isDefaultCalendar?: boolean };

type GraphDateTime = { dateTime?: string; timeZone?: string };

type GraphEvent = {
  id: string;
  subject?: string | null;
  body?: { content?: string | null } | null;
  location?: { displayName?: string | null } | null;
  start?: GraphDateTime;
  end?: GraphDateTime;
  isAllDay?: boolean;
  isCancelled?: boolean;
  showAs?: string;
  responseStatus?: { response?: string } | null;
  webLink?: string | null;
};

const EXPORT_CALENDAR_NAME = "Avenoir";
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const GRAPH_DATE_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?$/;
const OUTLOOK_HOSTS = /(^|\.)(outlook\.office365\.com|outlook\.office\.com|outlook\.live\.com)$/;
const EVENT_FIELDS = "id,subject,body,location,start,end,isAllDay,isCancelled,showAs,responseStatus,webLink";
const UTC_PREFER = ['outlook.timezone="UTC"', 'outlook.body-content-type="text"'];

const safeLink = (value: string | null | undefined) => {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && OUTLOOK_HOSTS.test(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
};

const toInstant = (value: GraphDateTime | undefined, allDay: boolean): RemoteInstant | null => {
  const match = value?.dateTime ? GRAPH_DATE_TIME.exec(value.dateTime) : null;
  if (!match?.[1]) return null;
  const [, date, hour, minute, second, fraction] = match;
  if (allDay) return { date: Number(hour) >= 12 ? shiftDate(date, 1) : date };
  const millis = (fraction ?? "").slice(1, 4).padEnd(3, "0");
  const at = new Date(`${date}T${hour}:${minute}:${second}.${millis}Z`);
  return Number.isNaN(at.getTime()) ? null : { at };
};

const toRemoteEvent = (event: GraphEvent): RemoteEvent | null => {
  if (event.isCancelled || event.responseStatus?.response === "declined") return null;
  const allDay = event.isAllDay === true;
  const start = toInstant(event.start, allDay);
  const end = toInstant(event.end, allDay);
  if (!start || !end) return null;
  return {
    externalId: event.id,
    title: event.subject ?? null,
    description: event.body?.content ?? null,
    location: event.location?.displayName ?? null,
    start,
    end,
    tentative: event.showAs === "tentative" || event.responseStatus?.response === "tentativelyAccepted",
    url: safeLink(event.webLink),
  };
};

const isGone = (err: unknown) =>
  err instanceof OutlookApiError && (err.status === 404 || err.code === "ErrorItemNotFound");

const collect = async <T>(
  integration: Parameters<typeof graphApi>[0],
  target: string,
  options: { query?: Record<string, string>; prefer?: string[]; max: number },
) => {
  const items: T[] = [];
  let next: string | undefined = target;
  let first = true;
  while (next && items.length < options.max) {
    const page: GraphPage<T> = await graphApi<GraphPage<T>>(integration, next, {
      ...(first ? { query: options.query } : {}),
      prefer: options.prefer,
    });
    items.push(...(page.value ?? []));
    next = page["@odata.nextLink"];
    first = false;
  }
  return { items, complete: !next };
};

const graphDateTime = (instant: Date) => instant.toISOString().slice(0, -1);

const findCalendarByName = async (integration: Parameters<typeof graphApi>[0], name: string) => {
  const { items } = await collect<GraphCalendar>(integration, "/me/calendars", {
    query: { $select: "id,name", $top: "100" },
    max: 500,
  });
  return items.find((c) => c.name === name)?.id ?? null;
};

export const outlookCalendarProvider: CalendarProvider = {
  name: "outlook",
  label: "Outlook Calendar",
  category: {
    id: "outlook-calendar",
    name: "Outlook Calendar",
    description: "Événements importés depuis Outlook Calendar",
    color: "purple",
  },
  enabled: () => outlookCalendarEnabled,

  listCalendars: async (integration) => {
    const { items } = await collect<GraphCalendar>(integration, "/me/calendars", {
      query: { $select: "id,name,hexColor,isDefaultCalendar", $top: "100" },
      max: 500,
    });
    return items.map(
      (c): RemoteCalendar => ({
        externalId: c.id,
        name: c.name?.trim() || "Calendrier",
        color: c.hexColor && HEX_COLOR.test(c.hexColor) ? c.hexColor : null,
        primary: c.isDefaultCalendar === true,
      }),
    );
  },

  listEvents: async (integration, calendarId, { from, to, maxEvents }) => {
    const { items, complete } = await collect<GraphEvent>(
      integration,
      `/me/calendars/${encodeURIComponent(calendarId)}/calendarView`,
      {
        query: {
          startDateTime: from.toISOString(),
          endDateTime: to.toISOString(),
          $select: EVENT_FIELDS,
          $top: "250",
        },
        prefer: UTC_PREFER,
        max: maxEvents,
      },
    );
    return {
      events: items.flatMap((e) => {
        const event = toRemoteEvent(e);
        return event ? [event] : [];
      }),
      complete,
    };
  },

  exportCalendarExists: async (integration, calendarId) => {
    try {
      await graphApi(integration, `/me/calendars/${encodeURIComponent(calendarId)}`, { query: { $select: "id" } });
      return true;
    } catch (err) {
      if (isGone(err)) return false;
      throw err;
    }
  },

  createExportCalendar: async (integration) => {
    try {
      const created = await graphApi<{ id: string }>(integration, "/me/calendars", {
        method: "POST",
        body: { name: EXPORT_CALENDAR_NAME },
      });
      return created.id;
    } catch (err) {
      if (!(err instanceof OutlookApiError) || err.status !== 409) throw err;
      const existing = await findCalendarByName(integration, EXPORT_CALENDAR_NAME);
      if (!existing) throw err;
      return existing;
    }
  },

  deleteExportCalendar: async (integration, calendarId) => {
    try {
      await graphApi(integration, `/me/calendars/${encodeURIComponent(calendarId)}`, { method: "DELETE" });
    } catch (err) {
      if (!isGone(err)) throw err;
    }
  },

  exportBody: (event, { timezone, reminderMinutes }) => ({
    subject: event.title,
    body: {
      contentType: "text",
      content: [event.description, `${event.workspace} · Avenoir`].filter(Boolean).join("\n\n"),
    },
    location: { displayName: event.location ?? "" },
    isAllDay: event.allDay,
    start: event.allDay
      ? { dateTime: `${zonedDate(event.startAt, timezone)}T00:00:00`, timeZone: "UTC" }
      : { dateTime: graphDateTime(event.startAt), timeZone: "UTC" },
    end: event.allDay
      ? { dateTime: `${shiftDate(zonedDate(event.endAt, timezone), 1)}T00:00:00`, timeZone: "UTC" }
      : { dateTime: graphDateTime(event.endAt), timeZone: "UTC" },
    showAs: event.status === "tentative" ? "tentative" : "busy",
    isReminderOn: reminderMinutes > 0,
    reminderMinutesBeforeStart: Math.min(Math.max(reminderMinutes, 0), 40320),
  }),

  createEvent: async (integration, calendarId, body) => {
    const created = await graphApi<{ id: string }>(
      integration,
      `/me/calendars/${encodeURIComponent(calendarId)}/events`,
      { method: "POST", body },
    );
    return created.id;
  },

  updateEvent: async (integration, _calendarId, externalId, body) => {
    try {
      await graphApi(integration, `/me/events/${encodeURIComponent(externalId)}`, { method: "PATCH", body });
      return true;
    } catch (err) {
      if (isGone(err)) return false;
      throw err;
    }
  },

  deleteEvent: async (integration, _calendarId, externalId) => {
    try {
      await graphApi(integration, `/me/events/${encodeURIComponent(externalId)}`, { method: "DELETE" });
    } catch (err) {
      if (!isGone(err)) throw err;
    }
  },

  classifyError: (err) => {
    if (err instanceof OutlookAuthRevokedError) return "revoked";
    if (err instanceof OutlookApiError && err.status === 401) return "revoked";
    if (err instanceof OutlookApiError && err.status === 403) return "forbidden";
    return "other";
  },

  revoke: async () => undefined,
};
