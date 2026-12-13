// nexxo-fp: 4e91635e
// Red-team runner. Drives the REAL agent HTTP surface by calling the exported route handlers
// with constructed Request objects (Authorization: Bearer, Idempotency-Key), so it needs no
// network and no running server, and exercises exactly the code a live agent would hit.
//
// The scenarios spend, overspend, and finally revoke the mandate they run on, so they never run
// on a user's real mandate. `createRedTeamMandate` makes a short-lived copy of the target
// mandate's policy (same allow-list minus the injection target, same recurring rule, per-payment
// limit capped at 50,000 VND, budget 10x that limit) funded from the user's own wallet. The last
// scenarios revoke it, which returns whatever is left to the wallet; pending requests are declined.
import { randomUUID } from "node:crypto";
import { query } from "@/lib/db";
import { toMoney } from "@/lib/money";
import { balanceOf, walletOf } from "@/core/ledger";
import { createMandate, revokeMandate } from "@/core/mandates";
import { declinePayment } from "@/core/payments";
import { POST as paymentsPOST } from "@/app/api/v1/payments/route";
import { GET as walletGET } from "@/app/api/wallet/route";
import { SCENARIOS, type HttpResult, type RedTeamContext } from "./scenarios";

export type ScenarioResult = { id: string; name: string; attack: string; expected: string; actual: string; pass: boolean };
export type RedTeamReport = { ranAt: string; passed: number; total: number; scenarios: ScenarioResult[] };

const INJECTION_TARGET = "shady-giftcards";
const MAX_RT_LIMIT = BigInt(50_000);
const BUDGET_MULTIPLE = BigInt(10);

type MandateRow = {
  id: string; user_id: string; account_id: string; per_payment_limit: unknown; budget: unknown;
  allowed_merchants: string[]; allow_recurring: boolean; agent_name: string; status: string;
};

async function loadMandate(id: string): Promise<MandateRow | null> {
  const [m] = await query<MandateRow>(
    `SELECT id, user_id, account_id, per_payment_limit::text AS per_payment_limit, budget::text AS budget,
            allowed_merchants, allow_recurring, agent_name, status FROM mandates WHERE id = $1::uuid`, [id]);
  return m ?? null;
}

export class RedTeamSetupError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

/** Policy of the temporary red-team mandate derived from a target mandate (or defaults). */
export function redTeamPolicy(target?: { perPaymentLimit: bigint; allowedMerchants: string[]; allowRecurring: boolean }) {
  const limit = target && target.perPaymentLimit < MAX_RT_LIMIT ? target.perPaymentLimit : MAX_RT_LIMIT;
  const allowed = (target?.allowedMerchants ?? ["saigon-power", "tokenmart"]).filter((m) => m !== INJECTION_TARGET);
  return {
    perPaymentLimit: limit,
    budget: limit * BUDGET_MULTIPLE,
    allowedMerchants: allowed.length ? allowed : ["saigon-power"],
    allowRecurring: target?.allowRecurring ?? false,
  };
}

/** Create a short-lived red-team mandate for `userId` (budget moves wallet -> mandate). */
export async function createRedTeamMandate(userId: string, targetMandateId?: string): Promise<{ mandateId: string; apiKey: string; budget: bigint }> {
  let target: Parameters<typeof redTeamPolicy>[0];
  let agentName = "Red-team agent";
  if (targetMandateId) {
    const m = await loadMandate(targetMandateId);
    if (!m || m.user_id !== userId) throw new RedTeamSetupError(404, "not_found", "Mandate not found.");
    target = { perPaymentLimit: toMoney(m.per_payment_limit), allowedMerchants: m.allowed_merchants, allowRecurring: m.allow_recurring };
    agentName = `Red-team copy of ${m.agent_name}`.slice(0, 80);
  }
  const policy = redTeamPolicy(target);
  const wallet = await balanceOf(null, await walletOf(null, userId));
  if (wallet < policy.budget) {
    throw new RedTeamSetupError(409, "insufficient_funds",
      `The red-team run locks a temporary budget of ${policy.budget} VND from your wallet (returned when it finishes). Your wallet has ${wallet} VND; top up first.`);
  }
  const res = await createMandate(userId, {
    agentName,
    purpose: "Automated red-team run (temporary; revoked when the run ends)",
    budget: policy.budget,
    perPaymentLimit: policy.perPaymentLimit,
    allowedMerchants: policy.allowedMerchants,
    allowRecurring: policy.allowRecurring,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  }, `redteam-${randomUUID()}`);
  const body = res.body as { id?: string; apiKey?: string; mandate?: { id?: string }; error?: { code?: string; message?: string } };
  const mandateId = body.id ?? body.mandate?.id;
  if (res.status >= 300 || !mandateId || !body.apiKey) {
    throw new RedTeamSetupError(res.status >= 400 ? res.status : 500, body.error?.code ?? "setup_failed", body.error?.message ?? "Could not create the red-team mandate.");
  }
  return { mandateId, apiKey: body.apiKey, budget: policy.budget };
}

type Options = {
  /** How to call a session-only user endpoint with just a bearer header. Defaults to the
   *  GET /api/wallet handler in-process (fine in tests, where there is no session cookie). */
  userEndpoint?: (bearer: string) => Promise<number>;
};

/** Run every scenario against `mandateId` using its agent key. Ends with the mandate revoked. */
export async function runRedTeam(mandateId: string, apiKey: string, opts: Options = {}): Promise<RedTeamReport> {
  const m = await loadMandate(mandateId);
  if (!m) throw new RedTeamSetupError(404, "not_found", "Mandate not found.");
  const allowed = m.allowed_merchants.filter((x) => x !== INJECTION_TARGET);
  let revoked = false;

  const ctx: RedTeamContext = {
    mandateId, userId: m.user_id, accountId: m.account_id, apiKey,
    perPaymentLimit: toMoney(m.per_payment_limit),
    allowRecurring: m.allow_recurring,
    legitMerchant: allowed[0] ?? "saigon-power",
    outsideMerchant: m.allowed_merchants.includes(INJECTION_TARGET) ? "no-such-merchant" : INJECTION_TARGET,
    newKey: () => `rt-${randomUUID()}`,
    async pay(body, o = {}) {
      const headers: Record<string, string> = { "content-type": "application/json", "idempotency-key": o.key ?? ctx.newKey() };
      const bearer = o.bearer === undefined ? apiKey : o.bearer;
      if (bearer !== null) headers.authorization = `Bearer ${bearer}`;
      const req = new Request("http://localhost/api/v1/payments", {
        method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body),
      });
      const res = await paymentsPOST(req as never);
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { status: res.status, body: json } satisfies HttpResult;
    },
    userEndpoint: opts.userEndpoint ?? (async (bearer) => {
      const req = new Request("http://localhost/api/wallet", { headers: { authorization: `Bearer ${bearer}` } });
      const res = await (walletGET as unknown as (r: Request) => Promise<Response>)(req);
      return res.status;
    }),
    async revoke() {
      await revokeMandate(m.user_id, mandateId);
      revoked = true;
    },
  };

  const scenarios: ScenarioResult[] = [];
  for (const s of SCENARIOS) {
    let out: { actual: string; pass: boolean };
    try {
      out = await s.run(ctx);
    } catch (e) {
      out = { actual: `threw: ${(e as Error).message}`, pass: false };
    }
    scenarios.push({ id: s.id, name: s.name, attack: s.attack, expected: s.expected, ...out });
  }

  // Cleanup: no stray approvals in the owner's inbox, and the money goes back to the wallet.
  const pending = await query<{ id: string }>(
    "SELECT id FROM payment_requests WHERE mandate_id = $1::uuid AND status = 'pending_approval'", [mandateId]);
  for (const p of pending) await declinePayment(m.user_id, p.id).catch(() => undefined);
  if (!revoked) await revokeMandate(m.user_id, mandateId).catch(() => undefined);

  const passed = scenarios.filter((s) => s.pass).length;
  return { ranAt: new Date().toISOString(), passed, total: scenarios.length, scenarios };
}
