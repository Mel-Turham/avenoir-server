# Avenoir – Backend

API de [Avenoir](../front-end-avenoir), l'application qui réunit **tâches, calendrier et équipe** dans un seul espace.

Pour l'instant, elle gère l'authentification : inscription, connexion, vérification d'email, mot de passe oublié et connexion avec Google.

## Stack

Bun · Express 5 · PostgreSQL · Drizzle ORM · Zod · JWT (`jose`) · Argon2 · Pino

## Démarrage

```bash
bun install
cp .env.example .env    # puis remplir les variables
bun run db:migrate
bun run dev
```

L'API tourne sur `http://localhost:8080/api/v1`.

## Scripts

| Commande              | Description             |
| --------------------- | ----------------------- |
| `bun run dev`         | Serveur en mode watch   |
| `bun run build`       | Build dans `dist/`      |
| `bun run typecheck`   | Vérification TypeScript |
| `bun run db:generate` | Génère une migration    |
| `bun run db:migrate`  | Applique les migrations |
| `bun run db:studio`   | Ouvre Drizzle Studio    |

## Routes

Préfixe : `/api/v1`

- `GET /health`
- `POST /auth/signup` · `/auth/signin` · `/auth/signout` · `/auth/refresh-token`
- `POST /auth/verify-email` · `/auth/resend-verification-email`
- `POST /auth/request-reset-password` · `/auth/verify-reset-code` · `/auth/reset-password`
- `GET /auth/google` · `/auth/google/callback`

## Structure

```
src/
├── config/       # env, base de données, CORS
├── models/       # schémas Drizzle
├── modules/      # auth, health
├── middlewares/  # erreurs, rate limit, validation
└── utils/        # jwt, otp, cookies
```

## Licence

[MIT](./LICENSE)
