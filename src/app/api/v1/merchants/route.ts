// nexxo-fp: 3ea160e6
import { listMerchants } from "@/core/merchants";
import { json, requireAgent } from "@/core/agent-auth";

/** Merchants, each flagged with whether this mandate may pay it without asking the human. */
export async function GET(req: Request) {
  const m = await requireAgent(req);
  if (m instanceof Response) return m;
  const rows = await listMerchants();
  return json({
    merchants: rows.map(({ id, name, category }) => ({ id, name, category, allowed: m.allowedMerchants.includes(id) })),
  });
}
