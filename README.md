# Avenoir – Backend

[![CI](https://github.com/Mel-Turham/server-avenoir/actions/workflows/ci.yml/badge.svg)](https://github.com/Mel-Turham/server-avenoir/actions/workflows/ci.yml)
[![Licence MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

API de [Avenoir](https://github.com/Mel-Turham/client-avenoir), l'application qui réunit **tâches, calendrier et équipe** dans un seul espace.

Elle gère les comptes et les sessions, les espaces de travail et leurs membres, les tâches, le calendrier, la messagerie en temps réel, les notifications (in-app, email et Web Push), la synchronisation avec Google Agenda et Outlook Calendar, et un client mail multi-comptes (Outlook, IMAP/SMTP) dans l'espace personnel.

## Stack

Bun · Express 5 · PostgreSQL · Drizzle ORM · Zod · Socket.IO · JWT (`jose`) · Argon2 · Cloudinary · Resend · Web Push · Pino

## Démarrage

```bash
bun install
cp .env.example .env    # puis remplir les variables
bun run db:migrate
bun run dev
```

L'API tourne sur `http://localhost:8080/api/v1`, le temps réel sur `/socket.io`.

## Documentation

La référence complète de l'API (routes, schémas, erreurs, exemples) est servie par le serveur, hors production ou si `API_DOCS_ENABLED=true` :

- `GET /api/docs` : interface Scalar
- `GET /api/docs/openapi.json` : document OpenAPI 3.1

Elle est générée depuis les schémas Zod des modules (`src/docs/`) : une route ajoutée doit aussi être déclarée dans `src/docs/openapi.ts`.

## Scripts

| Commande                 | Description                                       |
| ------------------------ | ------------------------------------------------- |
| `bun run dev`            | Serveur en mode watch                             |
| `bun run start`          | Applique les migrations puis démarre le serveur   |
| `bun run build`          | Build dans `dist/`                                |
| `bun run typecheck`      | Vérification TypeScript                           |
| `bun run db:generate`    | Génère une migration depuis les modèles           |
| `bun run db:migrate`     | Applique les migrations (drizzle-kit)             |
| `bun run db:migrate:run` | Applique les migrations (script embarqué)         |
| `bun run db:studio`      | Ouvre Drizzle Studio                              |

## Routes

Préfixe : `/api/v1`. Le détail de chaque route est dans `/api/docs`.

| Domaine              | Routes                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------ |
| Santé                | `/health`, `/health/db`                                                                    |
| Auth                 | `/auth/signup`, `/signin`, `/signout`, `/refresh-token`, vérification d'email, mot de passe oublié, `/auth/google` |
| Profil               | `/users/me`, `/users/me/avatar`, `/users/me/settings`, `/users/me/password`                |
| Sessions             | `GET /users/me/sessions`, `DELETE /users/me/sessions`, `DELETE /users/me/sessions/:sessionId` |
| Fuseaux horaires     | `/timezones`                                                                               |
| Invitations reçues   | `/users/me/invitations`                                                                    |
| Espaces              | `/workspaces`, `/workspaces/:id/members`, `/workspaces/:id/invitations`, `/workspaces/:id/transfer-ownership`, `/invitations/:token` |
| Tâches               | `/workspaces/:id/task-columns`, `/categories`, `/tasks`                                    |
| Calendrier           | `/workspaces/:id/events`                                                                   |
| Équipe et dashboard  | `/workspaces/:id/team-stats`, `/dashboard`, `/category-stats`                              |
| Messagerie           | `/workspaces/:id/conversations` (messages, pièces jointes, membres, épinglage)             |
| Notifications        | `/users/me/notifications`, `/users/me/push`                                                |
| Mails                | `/users/me/mail/accounts`, `/users/me/mail/accounts/:id/folders`, `/users/me/mail/accounts/:id/messages` (lecture, envoi, réponse, transfert, pièces jointes) |
| Intégrations         | `/integrations`, `/integrations/google/*`, `/integrations/outlook/*`                       |

## Sessions

Chaque connexion ouvre une session (refresh token en cookie `httpOnly`, access token JWT de 15 min qui porte l'id de session dans `sid`). Depuis les paramètres, l'utilisateur liste ses appareils connectés et peut en révoquer un, ou tous sauf le sien. Une session révoquée est refusée immédiatement par l'API et ses sockets sont fermés (`session:revoked`).

La liste des sessions révoquées avant l'expiration de leur access token est gardée en mémoire : en déploiement sur plusieurs instances, il faudra la partager (Redis, par exemple), comme l'adaptateur Socket.IO.

## Mails

Un client mail dans l'espace personnel, à la manière de Thunderbird : l'utilisateur connecte jusqu'à 5 comptes et lit, envoie, répond et transfère ses mails depuis Avenoir. Les mails ne sont pas stockés : chaque appel passe par le fournisseur. Seuls les identifiants (chiffrés avec `INTEGRATIONS_ENCRYPTION_KEY`) et l'état du temps réel sont en base (`mail_accounts`).

Chaque type de compte est un adaptateur qui implémente `MailProvider` (`src/modules/mail/providers/`) : les routes, la validation, le nettoyage du HTML et les événements temps réel sont communs. Aujourd'hui : Outlook (Microsoft Graph) et IMAP/SMTP pour les adresses pro et les autres fournisseurs (Gmail, Yahoo, iCloud… avec un mot de passe d'application), et Gmail par OAuth Google. L'adresse suffit à trouver les serveurs (`POST /users/me/mail/discover`). En IMAP, le temps réel passe par une connexion IDLE ouverte tant que l'utilisateur est connecté.

`GET /users/me/mail/inbox` fusionne les boîtes de réception de tous les comptes.

Chaque mail porte `senderLogo`, l'URL du logo de la marque de l'expéditeur, servie par `GET /mail/logos/:domain` (route publique, pour un `<img>`). Le serveur prend le logo BIMI de la marque, celui qu'affiche Gmail, sinon l'icône de son site, et le garde en mémoire 7 jours. Les adresses perso (Gmail, Outlook.com…) n'ont pas de logo. Renseignez `API_URL` (URL publique de l'API) pour que ces URL soient absolues.

### Gmail par OAuth

Avec `GMAIL_OAUTH_ENABLED=true`, un compte Gmail ou Google Workspace se connecte avec Google, sans mot de passe d'application : le client OAuth et la redirect URI de Google Agenda sont réutilisés, et les mails passent par IMAP et SMTP avec un jeton (XOAUTH2), comme dans Thunderbird. Le scope `https://mail.google.com/` est *restreint* : ajoutez-le à l'écran de consentement de la Google Cloud Console ; tant que l'app n'est pas validée par Google (audit de sécurité), seuls les comptes testeurs peuvent se connecter. Sans cette variable, la détection propose l'IMAP avec mot de passe d'application. Les mails de ces comptes partent par l'API Gmail en HTTPS, pas en SMTP. La connexion demande aussi la lecture des contacts (`contacts.readonly`, `contacts.other.readonly`) : comme dans Gmail, les mails affichent la photo Google des personnes de ces contacts. Activez l'API People dans la Google Cloud Console et ajoutez ces deux scopes à l'écran de consentement ; un compte connecté avant doit être reconnecté pour en profiter.

L'envoi des comptes IMAP/SMTP a besoin des ports sortants 465 ou 587 : certains hébergeurs les bloquent (Render sur l'offre gratuite, par exemple). Outlook et Gmail connectés par OAuth n'en dépendent pas.

### Outlook (mails et agenda)

Une seule App Registration sert aux mails et à Outlook Calendar ; l'utilisateur les connecte séparément, avec la même redirect URI.

Configuration :

1. Dans Microsoft Entra ID, créez une *App Registration* ouverte aux comptes professionnels et personnels, avec la redirect URI `OUTLOOK_REDIRECT_URI` (type Web) et un client secret.
2. Ajoutez les permissions déléguées Microsoft Graph : `openid`, `email`, `profile`, `offline_access`, `User.Read`, `Mail.ReadWrite`, `Mail.Send` et `Calendars.ReadWrite`.
3. Renseignez `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` et `OUTLOOK_REDIRECT_URI`.

Temps réel : avec `OUTLOOK_WEBHOOK_URL` (URL HTTPS publique de `/api/v1/integrations/outlook/webhook`), Graph notifie le serveur à chaque changement et les abonnements sont renouvelés toutes les heures. Sans elle (en local), la boîte de réception est relevée chaque minute pour les utilisateurs connectés. Dans les deux cas, le front reçoit `mail:received` et `mail:changed` par Socket.IO.

## Rôles et permissions

Chaque membre d'un espace a un rôle : `owner` (un seul par espace), `admin` ou `member`. Les droits de chaque rôle sont définis à un seul endroit, `src/lib/permissions.ts`, qui associe chaque permission (`boards:manage`, `tasks:delete:any`…) aux rôles qui la détiennent.

- Dans un service, `getAccessWith(workspaceId, userId, permission)` vérifie l'appartenance à l'espace puis la permission (`404` si l'utilisateur n'est pas membre, `403` s'il n'a pas le droit).
- Pour « son auteur ou un admin », `canOrOwns(role, permission, createdById, userId)`.
- La hiérarchie est appliquée par `canManageRole` : l'owner gère les admins et les membres, un admin ne gère que les membres.
- L'owner ne quitte son espace qu'après avoir transféré la propriété à un admin (`POST /workspaces/:id/transfer-ownership`).

Le front reçoit la liste des permissions de l'utilisateur dans le champ `permissions` de chaque espace. Pour ajouter un droit, déclarez-le dans `PERMISSIONS` et `GRANTS` : il apparaît automatiquement dans ce champ et dans la doc OpenAPI.

## Structure

```
src/
├── config/       # env, base de données, CORS
├── docs/         # OpenAPI et page Scalar
├── drizzle/      # migrations SQL
├── jobs/         # tâches planifiées (rappels, digests, synchro des agendas, relève Outlook, IDLE IMAP)
├── lib/          # permissions, Cloudinary, Resend, Web Push, temps réel, révocation de sessions
├── middlewares/  # auth, erreurs, rate limit, validation, uploads
├── models/       # schémas Drizzle
├── modules/      # auth, users, sessions, workspaces, tasks, events, chat, notifications, integrations, mail…
├── socket/       # serveur Socket.IO, présence
└── utils/        # jwt, otp, cookies, pkce
```

## CI/CD

### Intégration continue

Le workflow [`ci.yml`](.github/workflows/ci.yml) tourne sur chaque pull request et chaque push sur `main` :

- **Typecheck & build** : `tsc --noEmit`, `bun build`
- **Dependency audit** : `bun audit --audit-level=high`
- **Migrations & smoke test** : vérifie que les modèles et les migrations sont synchronisés, applique les migrations sur une base PostgreSQL vierge (deux fois, pour l'idempotence), puis démarre le serveur buildé et interroge `/health`, `/health/db` et la doc OpenAPI

### Versions et tags

Le workflow [`release.yml`](.github/workflows/release.yml) utilise [release-please](https://github.com/googleapis/release-please) :

1. À chaque push sur `main`, il ouvre ou met à jour une pull request de release qui calcule la prochaine version à partir des commits (`fix` → patch, `feat` → mineure, `!` ou `BREAKING CHANGE` → majeure ; avant la 1.0, une rupture fait passer à la mineure suivante).
2. Fusionner cette pull request met à jour `package.json` et `CHANGELOG.md`, crée le tag `vX.Y.Z` et publie la release GitHub.

Les commits doivent donc suivre [Conventional Commits](https://www.conventionalcommits.org/fr/) : `feat(mail): …`, `fix(chat): …`, `chore(deps): …`.

Le dépôt doit autoriser GitHub Actions à créer des pull requests : **Settings → Actions → General → Workflow permissions → Allow GitHub Actions to create and approve pull requests**.

## Licence

[MIT](./LICENSE) © Mel Turham
