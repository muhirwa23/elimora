import postgres from "postgres";
import { sslFor } from "./dbssl";

type Sql = ReturnType<typeof postgres>;

const globalForDb = globalThis as unknown as { elimoraSql?: Sql };

function databaseUrl(): string {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set. Add a Postgres database (for example Neon) and set DATABASE_URL.");
  }
  return url;
}

function create(): Sql {
  const url = databaseUrl();
  return postgres(url, {
    max: (() => {
      const parsed = Number(process.env.DB_POOL_MAX);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : (process.env.VERCEL === "1" ? 3 : 5);
    })(),
    idle_timeout: 20,
    prepare: false, // works through connection poolers (Neon, PgBouncer)
    ssl: sslFor(url),
    transform: postgres.camel,
    onnotice: () => {},
  });
}

/** Lazily created shared connection pool. Column names come back camelCased. */
export function db(): Sql {
  if (!globalForDb.elimoraSql) globalForDb.elimoraSql = create();
  return globalForDb.elimoraSql;
}

/** Close and clear the shared connection pool (used by test teardown and clean shutdown). */
export async function closeDb(): Promise<void> {
  const current = globalForDb.elimoraSql;
  globalForDb.elimoraSql = undefined;
  if (current) {
    await current.end({ timeout: 5 });
  }
}
