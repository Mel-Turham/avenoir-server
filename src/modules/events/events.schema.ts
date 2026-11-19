import { z } from "zod";
import { paginationQuerySchema } from "@/lib/pagination";
import { eventStatusEnum } from "@/models";
import { workspaceParamsSchema } from "@/modules/workspaces/workspaces.schema";

export const MAX_ATTENDEES = 100;

const status = z.enum(eventStatusEnum.enumValues);
const dateTime = z.iso.datetime({
  offset: true,
  message: "Date invalide (ISO 8601, ex. 2026-11-20T09:00:00.000Z).",
});

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `${max} caractères maximum.`)
    .nullable()
    .transform((value) => value || null);

const title = z
  .string()
  .trim()
  .min(1, "Le titre est obligatoire.")
  .max(200, "200 caractères maximum.");

const attendeeIds = z
  .array(z.uuid("Participant invalide."))
  .max(MAX_ATTENDEES, `${MAX_ATTENDEES} participants maximum.`)
  .transform((ids) => [...new Set(ids)]);

export const endsAfterStart = (start: string, end: string, allDay: boolean) => {
  const from = Date.parse(start);
  const to = Date.parse(end);
  return allDay ? to >= from : to > from;
};

export const END_BEFORE_START = "L'heure de fin doit être après l'heure de début.";

export const eventParamsSchema = workspaceParamsSchema.extend({
  eventId: z.uuid("Événement introuvable."),
});

export const createEventSchema = z
  .strictObject({
    title,
    description: optionalText(5000).optional(),
    location: optionalText(200).optional(),
    start: dateTime,
    end: dateTime,
    allDay: z.boolean().default(false),
    categoryId: z.string().trim().min(1).max(64).optional(),
    attendeeIds: attendeeIds.optional(),
    status: status.default("confirmed"),
  })
  .refine((data) => endsAfterStart(data.start, data.end, data.allDay), {
    message: END_BEFORE_START,
    path: ["end"],
  });
export type CreateEventInput = z.infer<typeof createEventSchema>;

export const updateEventSchema = z
  .strictObject({
    title,
    description: optionalText(5000),
    location: optionalText(200),
    start: dateTime,
    end: dateTime,
    allDay: z.boolean(),
    categoryId: z.string().trim().min(1).max(64),
    attendeeIds,
    status,
  })
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Aucun champ à mettre à jour.",
  });
export type UpdateEventInput = z.infer<typeof updateEventSchema>;

export const eventListQuerySchema = paginationQuerySchema
  .extend({
    from: dateTime.optional(),
    to: dateTime.optional(),
    attendeeId: z.uuid().optional(),
    categoryId: z.string().trim().min(1).max(64).optional(),
    status: status.optional(),
    q: z.string().trim().max(200).optional(),
  })
  .refine((data) => !data.from || !data.to || Date.parse(data.from) < Date.parse(data.to), {
    message: "`from` doit être avant `to`.",
    path: ["to"],
  });
export type EventListQuery = z.infer<typeof eventListQuerySchema>;
