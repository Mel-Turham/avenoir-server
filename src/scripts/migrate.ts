import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL manquant");
  process.exit(1);
}

const client = postgres(url, { max: 1, onnotice: () => {} });

try {
  await migrate(drizzle(client), { migrationsFolder: "./src/drizzle" });
  console.log("Migrations appliquées");
} catch (error) {
  console.error("Échec des migrations", error);
  process.exitCode = 1;
} finally {
  await client.end();
}
