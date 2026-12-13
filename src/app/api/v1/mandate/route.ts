// nexxo-fp: c9a15f8a
import { getMandateForAgent } from "@/core/mandates";
import { handleError, json, requireAgent } from "@/core/agent-auth";

/** The calling agent's own mandate: remaining budget, limits, allow-list, expiry. */
export async function GET(req: Request) {
  const m = await requireAgent(req);
  if (m instanceof Response) return m;
  try {
    const v = await getMandateForAgent(m.id);
    return json({
      mandate: {
        id: v.id, agentName: v.agentName, purpose: v.purpose, status: v.status, currency: "VND",
        budget: v.budget, remainingBudget: v.remainingBudget, perPaymentLimit: v.perPaymentLimit,
        allowedMerchants: v.allowedMerchants, allowRecurring: v.allowRecurring, expiresAt: v.expiresAt,
      },
    });
  } catch (e) {
    return handleError(e);
  }
}
