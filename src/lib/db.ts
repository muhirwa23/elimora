import postgres from "postgres";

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
  const local = /localhost|127\.0\.0\.1/.test(url);
  return postgres(url, {
    max: Number(process.env.DB_POOL_MAX || 5),
    idle_timeout: 20,
    prepare: false, // works through connection poolers (Neon, PgBouncer)
    ssl: local ? false : "require",
    transform: postgres.camel,
    onnotice: () => {},
  });
}

/** Lazily created shared connection pool. Column names come back camelCased. */
export function db(): Sql {
  if (!globalForDb.elimoraSql) globalForDb.elimoraSql = create();
  return globalForDb.elimoraSql;
}
