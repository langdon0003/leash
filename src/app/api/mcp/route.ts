// nexxo-fp: f2d8660d
// MCP server for agents (streamable HTTP, stateless). Auth: "Authorization: Bearer lsh_..." (the mandate key).
// Every tool re-reads the mandate from the DB, so a revoke takes effect on the very next call.
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { z } from "zod";
import { getMandateForAgent, loadMandate, mandateForApiKey } from "@/core/mandates";
import { requestPayment } from "@/core/payments";
import { listMerchants } from "@/core/merchants";
import { parseAmount } from "@/lib/money";

type Ctx = { http?: { authInfo?: { extra?: Record<string, unknown> } } };
const text = (v: unknown, isError = false) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, null, 2) }], isError });
const mandateIdOf = (ctx: Ctx) => String(ctx.http?.authInfo?.extra?.mandateId ?? "");

const handler = createMcpHandler((server) => {
  server.registerTool("get_mandate", {
    title: "Get my spending mandate",
    description:
      "Shows the spending mandate this agent works under: remaining budget, per-payment limit, merchants it may pay " +
      "without asking, whether recurring payments are allowed, and when it expires. All amounts are VND as integer " +
      "strings (VND has no decimals, \"150000\" = 150,000 đồng). Call this before planning purchases.",
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
  }, async (_args, ctx) => {
    const v = await getMandateForAgent(mandateIdOf(ctx as Ctx));
    return text({
      status: v.status, currency: "VND", purpose: v.purpose, remainingBudget: v.remainingBudget, budget: v.budget,
      perPaymentLimit: v.perPaymentLimit, allowedMerchants: v.allowedMerchants, allowRecurring: v.allowRecurring, expiresAt: v.expiresAt,
    });
  });

  server.registerTool("list_merchants", {
    title: "List merchants",
    description: "Lists merchants that can be paid. `allowed: true` means this mandate may pay it directly; paying any other " +
      "merchant creates a request the human must approve.",
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
  }, async (_args, ctx) => {
    const m = await loadMandate(null, mandateIdOf(ctx as Ctx));
    const rows = await listMerchants();
    return text(rows.map(({ id, name, category }) => ({ id, name, category, allowed: !!m?.allowedMerchants.includes(id) })));
  });

  server.registerTool("pay", {
    title: "Pay a merchant",
    description:
      "Pays a merchant from the mandate budget. `amount` is VND as an integer string, e.g. \"150000\" (no decimals, no separators). " +
      "Outcomes: status \"completed\" = paid; \"pending_approval\" = outside the mandate policy (merchant not allowed, over the " +
      "per-payment limit, or recurring not allowed), so it was sent to the human for passkey approval and is NOT paid yet, do not " +
      "retry it; \"declined\" = not paid (mandate revoked/expired or not enough budget left). The budget can never be exceeded. " +
      "Use a fresh unique idempotency_key per intended payment and reuse the same key only when retrying that same payment.",
    inputSchema: z.object({
      merchant_id: z.string().min(1).max(64).describe("Merchant id from list_merchants"),
      amount: z.string().regex(/^[1-9][0-9]{0,15}$/).describe("VND integer string, e.g. \"150000\""),
      description: z.string().min(1).max(200).describe("What the payment is for, shown to the human"),
      recurring: z.boolean().optional().describe("true if this sets up / is part of a recurring charge"),
      idempotency_key: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/).describe("8-128 chars [A-Za-z0-9_-], unique per payment"),
    }),
  }, async (args, ctx) => {
    const m = await loadMandate(null, mandateIdOf(ctx as Ctx));
    if (!m) return text({ error: "mandate not found" }, true);
    const res = await requestPayment(m, {
      merchantId: args.merchant_id, amount: parseAmount(args.amount), description: args.description, recurring: args.recurring ?? false,
    }, args.idempotency_key);
    return text({ ...(res.body as object), replayed: res.replayed }, res.status >= 400 && res.status !== 402);
  });
}, { serverInfo: { name: "leash", version: "1.0.0" } });

const authed = withMcpAuth(handler, async (_req, token) => {
  const m = token ? await mandateForApiKey(token) : null;
  return m ? { token: m.apiKeyPrefix, clientId: `mandate:${m.id}`, scopes: ["pay"], extra: { mandateId: m.id } } : undefined;
}, { required: true });

export { authed as GET, authed as POST, authed as DELETE };
