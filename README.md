# Avenoir – Backend

API de [Avenoir](../front-end-avenoir), l'application qui réunit **tâches, calendrier et équipe** dans un seul espace.

Elle gère les comptes et les sessions, les espaces de travail et leurs membres, les tâches, le calendrier, la messagerie en temps réel, les notifications (in-app, email et Web Push) et la synchronisation avec Google Agenda.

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
| Intégrations         | `/integrations`, `/integrations/google/*`                                                  |

## Sessions

Chaque connexion ouvre une session (refresh token en cookie `httpOnly`, access token JWT de 15 min qui porte l'id de session dans `sid`). Depuis les paramètres, l'utilisateur liste ses appareils connectés et peut en révoquer un, ou tous sauf le sien. Une session révoquée est refusée immédiatement par l'API et ses sockets sont fermés (`session:revoked`).

La liste des sessions révoquées avant l'expiration de leur access token est gardée en mémoire : en déploiement sur plusieurs instances, il faudra la partager (Redis, par exemple), comme l'adaptateur Socket.IO.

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
├── jobs/         # tâches planifiées (rappels, digests, synchro Google)
├── lib/          # permissions, Cloudinary, Resend, Web Push, temps réel, révocation de sessions
├── middlewares/  # auth, erreurs, rate limit, validation, uploads
├── models/       # schémas Drizzle
├── modules/      # auth, users, sessions, workspaces, tasks, events, chat, notifications, integrations…
├── socket/       # serveur Socket.IO, présence
└── utils/        # jwt, otp, cookies, pkce
```

## Licence

[MIT](./LICENSE)
