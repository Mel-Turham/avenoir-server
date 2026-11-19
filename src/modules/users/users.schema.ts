import { z } from "zod";
import {
  accentColorEnum,
  calendarViewEnum,
  timeFormatEnum,
  userColorEnum,
  userStatusEnum,
} from "@/models";
import { isValidTimeZone, passwordSchema } from "@/modules/auth/auth.schema";

// Chaîne optionnelle effaçable : "" ou null => null
const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Maximum ${max} caractères.`)
    .nullable()
    .transform((value) => (value ? value : null));

const hour = z.number().int().min(0).max(24);

export const updateProfileSchema = z
  .strictObject({
    name: z
      .string()
      .trim()
      .min(1, "Le nom est requis.")
      .max(100, "Le nom ne doit pas dépasser 100 caractères."),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(
        /^[a-z0-9](?:[a-z0-9._]{1,28}[a-z0-9])$/,
        "3 à 30 caractères : lettres, chiffres, points ou underscores.",
      )
      .nullable(),
    phone: nullableText(32).refine(
      (value) => value === null || /^\+?[0-9 ().-]{6,31}$/.test(value),
      "Numéro de téléphone invalide.",
    ),
    location: nullableText(120),
    color: z.enum(userColorEnum.enumValues),
    status: z.enum(userStatusEnum.enumValues),
    workHours: z
      .tuple([hour, hour])
      .refine(([start, end]) => start < end, {
        message: "L'heure de fin doit être après l'heure de début.",
      }),
    timezone: z
      .string()
      .max(64)
      .refine(isValidTimeZone, "Fuseau horaire invalide."),
  })
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Aucun champ à mettre à jour.",
  });
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const updateSettingsSchema = z
  .strictObject({
    accentColor: z.enum(accentColorEnum.enumValues),
    weekStartsOn: z.union([z.literal(0), z.literal(1)]),
    weekendDays: z
      .array(z.number().int().min(0).max(6))
      .max(7)
      .refine((days) => new Set(days).size === days.length, {
        message: "Jours en double.",
      }),
    defaultView: z.enum(calendarViewEnum.enumValues),
    dayStartHour: z.number().int().min(0).max(23),
    defaultEventMinutes: z.number().int().min(5).max(1440),
    timeFormat: z.enum(timeFormatEnum.enumValues),
    showWeekends: z.boolean(),
    notifyEmail: z.boolean(),
    notifyPush: z.boolean(),
    reminderMinutes: z.number().int().min(0).max(10080),
  })
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Aucun champ à mettre à jour.",
  });
export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;

export const changePasswordSchema = z.strictObject({
  // Absent pour un compte Google sans mot de passe
  currentPassword: z.string().min(1).max(128).optional(),
  newPassword: passwordSchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const deleteAccountSchema = z.strictObject({
  password: z.string().min(1).max(128).optional(),
  confirm: z.literal("SUPPRIMER", {
    error: 'Saisissez "SUPPRIMER" pour confirmer.',
  }),
});
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;
