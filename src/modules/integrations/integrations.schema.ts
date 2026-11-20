import { z } from "zod";

export const MAX_SELECTED_CALENDARS = 50;

export const calendarSelectionSchema = z.strictObject({
  calendars: z
    .array(
      z.strictObject({
        id: z.uuid("Agenda introuvable."),
        selected: z.boolean(),
      }),
    )
    .min(1, "Aucun agenda à mettre à jour.")
    .max(MAX_SELECTED_CALENDARS, `${MAX_SELECTED_CALENDARS} agendas maximum.`),
});
export type CalendarSelectionInput = z.infer<typeof calendarSelectionSchema>;

export const disconnectQuerySchema = z.strictObject({
  removeCalendar: z.stringbool().default(true),
});
export type DisconnectQuery = z.infer<typeof disconnectQuerySchema>;

export const callbackQuerySchema = z.object({
  code: z.string().min(1).max(2048).optional(),
  state: z.string().min(1).max(256).optional(),
  error: z.string().max(256).optional(),
});
