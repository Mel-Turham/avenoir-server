import type { CalendarEvent } from "@/models";

export const toEvent = (
  event: CalendarEvent,
  attendeeIds: string[],
  canEdit: boolean,
) => ({
  id: event.id,
  title: event.title,
  ...(event.description ? { description: event.description } : {}),
  ...(event.location ? { location: event.location } : {}),
  start: event.startAt,
  end: event.endAt,
  allDay: event.allDay,
  categoryId: event.categoryId,
  attendeeIds,
  status: event.status,
  createdById: event.createdById,
  canEdit,
  createdAt: event.createdAt,
  updatedAt: event.updatedAt,
});
