import { z } from "zod";

const emailSchema = z
  .string()
  .trim()
  .min(1, "email_required")
  .max(254, "email_too_long")
  .toLowerCase()
  .pipe(z.email("email_invalid"));
const passwordSchema = z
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
