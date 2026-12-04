import type { MailProviderName } from "@/models";

export const MAIL_BRANDS = [
  "gmail",
  "google_workspace",
  "outlook",
  "microsoft365",
  "yahoo",
  "icloud",
  "aol",
  "orange",
  "free",
  "sfr",
  "laposte",
  "gmx",
  "ovh",
  "ionos",
  "zoho",
  "fastmail",
  "other",
] as const;

export type MailBrandKey = (typeof MAIL_BRANDS)[number];

export type MailBrand = { key: MailBrandKey; name: string; appPasswordUrl: string | null };

export const MICROSOFT_DOMAINS = new Set([
  "outlook.com", "outlook.fr", "outlook.be", "outlook.de", "outlook.es", "outlook.it",
  "hotmail.com", "hotmail.fr", "hotmail.be", "hotmail.co.uk", "hotmail.de", "hotmail.es", "hotmail.it",
  "live.com", "live.fr", "live.be", "live.co.uk", "msn.com", "windowslive.com",
]);
export const GOOGLE_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

const APP_PASSWORD_URLS: Partial<Record<MailBrandKey, string>> = {
  gmail: "https://myaccount.google.com/apppasswords",
  google_workspace: "https://myaccount.google.com/apppasswords",
  yahoo: "https://login.yahoo.com/myaccount/security/app-password",
  icloud: "https://account.apple.com/account/manage",
  aol: "https://login.aol.com/account/security/app-passwords",
  zoho: "https://accounts.zoho.com/home#security/app_password",
  fastmail: "https://app.fastmail.com/settings/security/apppasswords",
};

const NAMES: Record<MailBrandKey, string> = {
  gmail: "Gmail",
  google_workspace: "Google Workspace",
  outlook: "Outlook",
  microsoft365: "Microsoft 365",
  yahoo: "Yahoo Mail",
  icloud: "iCloud Mail",
  aol: "AOL Mail",
  orange: "Orange",
  free: "Free",
  sfr: "SFR",
  laposte: "La Poste",
  gmx: "GMX",
  ovh: "OVHcloud",
  ionos: "IONOS",
  zoho: "Zoho Mail",
  fastmail: "Fastmail",
  other: "Messagerie",
};

const HOST_RULES: [RegExp, MailBrandKey][] = [
  [/(?:^|\.)(?:gmail|googlemail)\.com$/, "gmail"],
  [/(?:^|\.)(?:office365|outlook)\.com$/, "microsoft365"],
  [/(?:^|\.)yahoo\.com$/, "yahoo"],
  [/(?:^|\.)mail\.me\.com$/, "icloud"],
  [/(?:^|\.)aol\.com$/, "aol"],
  [/(?:^|\.)orange\.fr$/, "orange"],
  [/(?:^|\.)free\.fr$/, "free"],
  [/(?:^|\.)sfr\.fr$/, "sfr"],
  [/(?:^|\.)laposte\.net$/, "laposte"],
  [/(?:^|\.)gmx\.[a-z.]+$/, "gmx"],
  [/(?:^|\.)ovh\.(?:net|com|ca)$/, "ovh"],
  [/(?:^|\.)(?:ionos|1and1|1und1)\.[a-z.]+$/, "ionos"],
  [/(?:^|\.)zoho(?:mail)?\.[a-z.]+$/, "zoho"],
  [/(?:^|\.)(?:fastmail|messagingengine)\.com$/, "fastmail"],
];

export const brand = (key: MailBrandKey): MailBrand => ({
  key,
  name: NAMES[key],
  appPasswordUrl: APP_PASSWORD_URLS[key] ?? null,
});

const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1).toLowerCase();

export const brandOf = (account: {
  provider: MailProviderName;
  email: string;
  imapHost?: string | null;
}): MailBrand => {
  const domain = domainOf(account.email);
  if (account.provider === "outlook") return brand(MICROSOFT_DOMAINS.has(domain) ? "outlook" : "microsoft365");
  if (account.provider === "gmail") return brand(GOOGLE_DOMAINS.has(domain) ? "gmail" : "google_workspace");
  const host = account.imapHost?.toLowerCase() ?? "";
  const key = HOST_RULES.find(([pattern]) => pattern.test(host))?.[1] ?? "other";
  if (key === "gmail" && !GOOGLE_DOMAINS.has(domain)) return brand("google_workspace");
  if (key === "microsoft365" && MICROSOFT_DOMAINS.has(domain)) return brand("outlook");
  return brand(key);
};

export const authFailureMessage = (target: MailBrand, appPasswordRequired: boolean) => {
  if (target.key === "outlook" || target.key === "microsoft365") {
    return `${target.name} n'accepte plus la connexion par mot de passe : connectez cette adresse avec le bouton Outlook.`;
  }
  if (target.appPasswordUrl) {
    return `${target.name} a refusé le mot de passe. Utilisez un mot de passe d'application (et non le mot de passe habituel du compte), à créer dans les réglages de sécurité ${target.name}.`;
  }
  if (appPasswordRequired) {
    return "Le serveur exige un mot de passe d'application. Créez-en un dans les réglages de sécurité de votre messagerie.";
  }
  return "Le serveur mail a refusé l'identifiant ou le mot de passe. Vérifiez-les ; si la double authentification est activée, utilisez un mot de passe d'application.";
};
