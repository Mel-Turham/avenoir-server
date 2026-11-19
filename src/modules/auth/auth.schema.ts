import { z } from "zod";

const emailSchema = z
  .string()
  .trim()
  .min(1, "email_required")
  .max(254, "email_too_long")
  .toLowerCase()
  .pipe(z.email("email_invalid"));
export const passwordSchema = z
  .string()
  .trim()
  .min(8, "Utilisez au moins 8 caractères.")
  .max(128, "Le mot de passe ne doit pas dépasser 128 caractères.")
  .regex(/\p{Ll}/u, "Ajoutez une minuscule.")
  .regex(/\p{Lu}/u, "Ajoutez une majuscule.")
  .regex(/\d/, "Ajoutez un chiffre.")
  .regex(/[^\p{L}\d\s]/u, "Ajoutez un symbole.");

export const signUpSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema,
});

export const signInSchema = z.strictObject({
  email: emailSchema,
  password: z
    .string()
    .trim()
    .min(1, "password_required")
    .max(128, "password_too_long"),
});

export type SignUpInput = z.infer<typeof signUpSchema>;
export type SignInInput = z.infer<typeof signInSchema>;

export const verifyEmailSchema = z.strictObject({
  token: z.string().min(1, "Le token est requis.").max(256),
});
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

export const requestResetPasswordSchema = z.strictObject({
  email: emailSchema,
});
export type RequestResetPasswordInput = z.infer<
  typeof requestResetPasswordSchema
>;

export const resendVerificationSchema = z.strictObject({
  email: emailSchema,
});
export type ResendVerificationInput = z.infer<typeof resendVerificationSchema>;

export const verifyResetCodeSchema = z.strictObject({
  email: emailSchema,
  code: z.string().regex(/^\d{6}$/, "Le code doit contenir 6 chiffres."),
});
export type VerifyResetCodeInput = z.infer<typeof verifyResetCodeSchema>;

export const isValidTimeZone = (value: string) => {
  try {
    new Intl.DateTimeFormat("fr-FR", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

const timeZoneSchema = z
  .string()
  .max(64)
  .refine(isValidTimeZone)
  .optional()
  .catch(undefined);

export const resetPasswordSchema = z.strictObject({
  resetToken: z.string().min(1).max(256),
  password: passwordSchema,
  timeZone: timeZoneSchema,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const claimsSchema = z.object({
  sub: z.string(),
  email: z.string(),
  email_verified: z.boolean(),
  name: z.string().optional(),
  picture: z.string().optional(),
  nonce: z.string().optional(),
});

export const tokenResponseSchema = z.object({ id_token: z.string() });

export const oauthCookieSchema = z.object({
  state: z.string(),
  codeVerifier: z.string(),
  nonce: z.string(),
});
