import postgres from "postgres";

export type Sql = postgres.Sql;

let client: Sql | undefined;

/**
 * The shared PostgreSQL client, created on first use from DATABASE_URL.
 *
 * Lazy so the dev server still starts (and the map still works) on a machine
 * with no database configured; only routes that need the database fail.
 */
export function getSql(): Sql {
  if (!client) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error("DATABASE_URL is not set; add it to .env (see src/server/README.md)");
    }
    client = postgres(url);
  }
  return client;
}
