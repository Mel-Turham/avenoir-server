export type MailSecurity = "tls" | "starttls";
export type ServerSettings = { host: string; port: number; security: MailSecurity };

export const ALLOWED_IMAP: Record<number, MailSecurity> = { 993: "tls", 143: "starttls" };
export const ALLOWED_SMTP: Record<number, MailSecurity> = { 465: "tls", 587: "starttls" };
