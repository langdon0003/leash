// nexxo-fp: 9753e11b
// Every test file: `beforeAll(resetDb)`. Uses real Postgres from TEST_DATABASE_URL
// (concurrency tests need real row locks), falls back to in-memory PGlite.
import { closeDb, migrate, query } from "@/lib/db";
import { seedMerchants } from "@/core/merchants";

export const REAL_PG = Boolean(process.env.DATABASE_URL);

export async function resetDb() {
  await query("DROP SCHEMA public CASCADE");
  await query("CREATE SCHEMA public");
  await migrate();
  await seedMerchants();
}

export async function createTestUser(email = `u${Math.random().toString(36).slice(2, 10)}@test.local`) {
  const [u] = await query<{ id: string }>("INSERT INTO users (email) VALUES ($1) RETURNING id", [email]);
  const [w] = await query<{ id: string }>(
    "INSERT INTO accounts (kind, user_id, name) VALUES ('wallet', $1, 'Wallet') RETURNING id", [u.id]);
  return { id: u.id, email, walletId: w.id };
}

export { closeDb };
