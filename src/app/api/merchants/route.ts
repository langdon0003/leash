// nexxo-fp: de862da4
import { listMerchants } from "@/core/merchants";
import { json } from "@/core/agent-auth";

/** Public: the simulated merchant catalogue. */
export async function GET() {
  const rows = await listMerchants();
  return json({ merchants: rows.map(({ id, name, category }) => ({ id, name, category })) });
}
