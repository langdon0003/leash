// nexxo-fp: b99a6cf0
// Tiny SQL layer. Real Postgres (DATABASE_URL) in prod/tests; embedded PGlite when no URL
// is set, so `npm run demo` works with zero setup. No ORM on purpose: the money code is SQL
// you can read top to bottom.
import fs from "node:fs";
import path from "node:path";

export interface Tx {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

type Driver = {
  query: Tx["query"];
  tx<T>(fn: (t: Tx) => Promise<T>): Promise<T>;
  exec(sqlText: string): Promise<void>;
  end(): Promise<void>;
};

let driverPromise: Promise<Driver> | null = null;

async function makeDriver(): Promise<Driver> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { default: postgres } = await import("postgres");
    const sql = postgres(url, { max: Number(process.env.DB_POOL_MAX ?? 10), prepare: false, onnotice: () => {} });
    const wrap = (s: typeof sql): Tx => ({
      query: async (text, params = []) => (await s.unsafe(text, params as never[])) as never,
    });
    return {
      query: wrap(sql).query,
      tx: (fn) => sql.begin((t) => fn(wrap(t as unknown as typeof sql))) as never,
      exec: async (text) => { await sql.unsafe(text); },
      end: () => sql.end(),
    };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite(process.env.PGLITE_DIR ?? path.join(process.cwd(), ".pglite"));
  await db.exec(fs.readFileSync(path.join(process.cwd(), "db/schema.sql"), "utf8"));
  return {
    query: async (text, params = []) => (await db.query(text, params as never[])).rows as never,
    tx: (fn) => db.transaction((t) => fn({ query: async (text, params = []) => (await t.query(text, params as never[])).rows as never })),
    exec: async (text) => { await db.exec(text); },
    end: () => db.close(),
  };
}

function driver() {
  driverPromise ??= makeDriver();
  return driverPromise;
}

export async function query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]> {
  return (await driver()).query<T>(text, params);
}

/** Run fn in one DB transaction (READ COMMITTED). Money code adds its own locks. */
export async function tx<T>(fn: (t: Tx) => Promise<T>): Promise<T> {
  return (await driver()).tx(fn);
}

export async function migrate(): Promise<void> {
  const d = await driver();
  await d.exec(fs.readFileSync(path.join(process.cwd(), "db/schema.sql"), "utf8"));
}

export async function closeDb(): Promise<void> {
  if (!driverPromise) return;
  const d = await driverPromise;
  driverPromise = null;
  await d.end();
}
