// nexxo-fp: 69d59e89
// Simulated merchants (all fictional). Each has a ledger account that receives agent payments.
import { query, tx } from "@/lib/db";

export const MERCHANTS = [
  { id: "saigon-power", name: "Saigon Power (electricity)", category: "utilities" },
  { id: "aqua-hcmc", name: "Aqua HCMC (water)", category: "utilities" },
  { id: "fiberlink", name: "FiberLink Internet", category: "utilities" },
  { id: "skyfly-air", name: "SkyFly Air", category: "travel" },
  { id: "staynow", name: "StayNow Hotels", category: "travel" },
  { id: "tokenmart", name: "TokenMart (LLM API credits)", category: "software" },
  { id: "streamly", name: "Streamly (video subscription)", category: "subscriptions" },
  { id: "shady-giftcards", name: "QuickGift Cards (unverified)", category: "gift_cards" },
] as const;

export type MerchantId = (typeof MERCHANTS)[number]["id"];

export async function seedMerchants(): Promise<void> {
  await tx(async (t) => {
    await t.query("SELECT pg_advisory_xact_lock(7001)");
    for (const m of MERCHANTS) {
      const exists = await t.query("SELECT 1 FROM merchants WHERE id = $1", [m.id]);
      if (exists.length) continue;
      const [acc] = await t.query<{ id: string }>(
        "INSERT INTO accounts (kind, name) VALUES ('merchant', $1) RETURNING id", [m.name]);
      await t.query("INSERT INTO merchants (id, name, category, account_id) VALUES ($1,$2,$3,$4)",
        [m.id, m.name, m.category, acc.id]);
    }
    const f = await t.query("SELECT 1 FROM accounts WHERE kind = 'funding'");
    if (!f.length) await t.query("INSERT INTO accounts (kind, name) VALUES ('funding', 'Demo funding source')");
  });
}

export async function listMerchants() {
  return query<{ id: string; name: string; category: string; account_id: string }>(
    "SELECT id, name, category, account_id FROM merchants ORDER BY category, name");
}
