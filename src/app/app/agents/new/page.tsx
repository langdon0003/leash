// nexxo-fp: bc13f865
"use client";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { api, ApiError, asList, big, newIdemKey, type Merchant, type Wallet } from "@/lib/api-client";
import { formatVND } from "@/lib/money";
import { useApi } from "@/components/use-api";
import { Alert, Button, ButtonLink, Card, PageHeader, Skeleton, cx } from "@/components/ui";
import { CodeBlock, CopyButton } from "@/components/copy-button";

const EXPIRY = [
  { days: 1, label: "1 day" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
];
const CATEGORY: Record<string, string> = {
  utilities: "Utilities", travel: "Travel", software: "Software", subscriptions: "Subscriptions", gift_cards: "Gift cards",
};

// Current minute, client-only (stable snapshot, no Date during prerender).
const subscribeMinute = (cb: () => void) => { const t = setInterval(cb, 30_000); return () => clearInterval(t); };
const minuteNow = () => Math.floor(Date.now() / 60_000) * 60_000;
const noNow = () => null;

const digits = (s: string) => s.replace(/\D/g, "").replace(/^0+/, "").slice(0, 15);
const show = (s: string) => (s ? formatVND(BigInt(s)).replace(" ₫", "") : "");

function listNames(names: string[]) {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

type Created = { id: string; apiKey: string; agentName: string };

export default function NewMandatePage() {
  const merchantsQ = useApi<unknown>("/api/merchants");
  const walletQ = useApi<Wallet>("/api/wallet");
  const merchants = asList<Merchant>(merchantsQ.data, "merchants");
  const now = useSyncExternalStore(subscribeMinute, minuteNow, noNow);

  const [agentName, setAgentName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [budget, setBudget] = useState("");
  const [limit, setLimit] = useState("");
  const [allowed, setAllowed] = useState<string[]>([]);
  const [recurring, setRecurring] = useState(false);
  const [days, setDays] = useState(7);
  const [attempt, setAttempt] = useState<{ key: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);

  const expiresAt = now !== null ? new Date(now + days * 86_400_000) : null;
  const available = walletQ.data ? big(walletQ.data.walletBalance) : null;

  const problems: string[] = [];
  if (!agentName.trim()) problems.push("Give the agent a name.");
  if (!purpose.trim()) problems.push("Describe what the agent is for.");
  if (!budget) problems.push("Set a budget.");
  if (!limit) problems.push("Set a per-payment limit.");
  if (budget && limit && BigInt(limit) > BigInt(budget)) problems.push("The per-payment limit cannot be larger than the budget.");
  if (budget && available !== null && BigInt(budget) > available) problems.push(`Your wallet has ${formatVND(available)} available. Top up or lower the budget.`);
  if (allowed.length === 0) problems.push("Pick at least one merchant the agent may pay without asking.");

  const merchantNames = merchants.filter((m) => allowed.includes(m.id)).map((m) => m.name);
  const summary =
    agentName.trim() && budget && limit && allowed.length && expiresAt
      ? `${agentName.trim()} can spend up to ${formatVND(BigInt(budget))}, at most ${formatVND(BigInt(limit))} per payment, only at ${listNames(merchantNames)}${recurring ? ", including recurring payments" : ""}, until ${expiresAt.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}. Anything else asks you first.`
      : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (problems.length || !expiresAt) { setError(problems[0] ?? "Please complete the form."); return; }
    const payload = {
      agentName: agentName.trim(), purpose: purpose.trim(), budget, perPaymentLimit: limit,
      allowedMerchants: allowed, allowRecurring: recurring, expiresAt: expiresAt.toISOString(),
    };
    const bodyStr = JSON.stringify(payload);
    const a = attempt && attempt.body === bodyStr ? attempt : { key: newIdemKey(), body: bodyStr };
    setAttempt(a);
    setBusy(true); setError(null);
    try {
      const res = await api<Record<string, unknown>>("/api/mandates", { body: payload, idempotencyKey: a.key });
      const m = (res.mandate ?? res) as Record<string, unknown>;
      setCreated({ id: String(m.id ?? res.id ?? ""), apiKey: String(res.apiKey ?? m.apiKey ?? ""), agentName: payload.agentName });
    } catch (err) {
      const e2 = err as ApiError;
      if (!(e2.status === 0 || e2.status >= 500)) setAttempt(null);
      setError(e2.message);
    } finally {
      setBusy(false);
    }
  }

  if (created) return <KeyOnce created={created} />;

  return (
    <div>
      <PageHeader title="New agent mandate" subtitle="The budget moves out of your wallet into this agent's own account. It can never spend more." />
      <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[1fr_20rem]" noValidate>
        <div className="space-y-6">
          <Card>
            <h2 className="font-semibold text-ink">Agent</h2>
            <div className="mt-4 space-y-4">
              <Field id="agentName" label="Agent name" hint="e.g. Claude Travel">
                <input id="agentName" value={agentName} onChange={(e) => setAgentName(e.target.value)} maxLength={60} className={inputCls} required />
              </Field>
              <Field id="purpose" label="Purpose" hint="What should it do? e.g. Book flights and hotels for the Da Nang trip">
                <input id="purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)} maxLength={200} className={inputCls} required />
              </Field>
            </div>
          </Card>

          <Card>
            <h2 className="font-semibold text-ink">Money</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field id="budget" label="Total budget (₫)" hint={available !== null ? `Available: ${formatVND(available)}` : undefined}>
                <input id="budget" inputMode="numeric" placeholder="3.000.000" value={show(budget)} onChange={(e) => setBudget(digits(e.target.value))} className={cx(inputCls, "tabular-nums")} required />
              </Field>
              <Field id="limit" label="Per-payment limit (₫)" hint="Bigger payments ask you first">
                <input id="limit" inputMode="numeric" placeholder="1.500.000" value={show(limit)} onChange={(e) => setLimit(digits(e.target.value))} className={cx(inputCls, "tabular-nums")} required />
              </Field>
            </div>
          </Card>

          <Card>
            <fieldset>
              <legend className="font-semibold text-ink">Allowed merchants</legend>
              <p className="mt-1 text-sm text-ink-soft">The agent can pay these without asking. Any other merchant waits for your passkey.</p>
              {merchantsQ.error && !merchantsQ.data ? (
                <div className="mt-4"><Alert>{merchantsQ.error.message}</Alert></div>
              ) : !merchantsQ.data ? (
                <Skeleton className="mt-4 h-32" />
              ) : (
                <div className="mt-4 space-y-4">
                  {Object.entries(Object.groupBy(merchants, (m) => m.category)).map(([cat, list]) => (
                    <div key={cat}>
                      <p className="text-xs font-medium uppercase tracking-wide text-ink-soft">{CATEGORY[cat] ?? cat}</p>
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        {(list ?? []).map((m) => (
                          <label key={m.id} className={cx("flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm", allowed.includes(m.id) ? "border-accent bg-accent-soft" : "border-line hover:bg-muted")}>
                            <input
                              type="checkbox"
                              className="size-4 accent-accent"
                              checked={allowed.includes(m.id)}
                              onChange={(e) => setAllowed((a) => (e.target.checked ? [...a, m.id] : a.filter((x) => x !== m.id)))}
                            />
                            <span className="text-ink">{m.name}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </fieldset>
          </Card>

          <Card>
            <h2 className="font-semibold text-ink">Rules</h2>
            <label className="mt-4 flex cursor-pointer items-start justify-between gap-4">
              <span>
                <span className="block text-sm font-medium text-ink">Allow recurring payments</span>
                <span className="block text-sm text-ink-soft">Subscriptions and repeat charges. Off means each one asks you first.</span>
              </span>
              <input type="checkbox" role="switch" aria-checked={recurring} checked={recurring} onChange={(e) => setRecurring(e.target.checked)} className="peer sr-only" />
              <span aria-hidden className={cx("relative mt-1 h-6 w-11 shrink-0 rounded-full transition-colors peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent", recurring ? "bg-accent" : "bg-line")}>
                <span className={cx("absolute top-0.5 size-5 rounded-full bg-white shadow transition-all", recurring ? "left-[1.375rem]" : "left-0.5")} />
              </span>
            </label>
            <fieldset className="mt-6">
              <legend className="text-sm font-medium text-ink">Expires after</legend>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {EXPIRY.map((x) => (
                  <label key={x.days} className={cx("flex min-h-10 cursor-pointer items-center justify-center rounded-xl border text-sm font-medium has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent", days === x.days ? "border-accent bg-accent-soft text-accent" : "border-line text-ink hover:bg-muted")}>
                    <input type="radio" name="expiry" className="sr-only" checked={days === x.days} onChange={() => setDays(x.days)} />
                    {x.label}
                  </label>
                ))}
              </div>
              <p className="mt-2 text-xs text-ink-soft">Unspent budget returns to your wallet when the mandate ends or you revoke it.</p>
            </fieldset>
          </Card>
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <Card className="border-accent/30">
            <h2 className="font-semibold text-ink">Summary</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink" aria-live="polite">
              {summary ?? <span className="text-ink-soft">Fill in the form to see what this agent will be allowed to do.</span>}
            </p>
            {error && <div className="mt-4"><Alert>{error}</Alert></div>}
            <Button type="submit" loading={busy} disabled={problems.length > 0} className="mt-4 w-full">
              Lock budget and create
            </Button>
            {problems.length > 0 && (agentName || budget || limit || allowed.length > 0) && (
              <p className="mt-2 text-xs text-ink-soft">{problems[0]}</p>
            )}
          </Card>
        </aside>
      </form>
    </div>
  );
}

const inputCls = "mt-1 w-full rounded-xl border border-line bg-surface px-3 py-2 text-ink placeholder:text-ink-soft/60";

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-ink">{label}</label>
      {children}
      {hint && <p className="mt-1 text-xs text-ink-soft">{hint}</p>}
    </div>
  );
}

function KeyOnce({ created }: { created: Created }) {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const mcp = `claude mcp add --transport http leash ${origin}/api/mcp --header "Authorization: Bearer ${created.apiKey}"`;
  const curl = `curl -X POST ${origin}/api/v1/payments \\
  -H "Authorization: Bearer ${created.apiKey}" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -d '{"merchantId":"skyfly-air","amount":"1200000","description":"HAN-DAD flight","recurring":false}'`;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader title={`${created.agentName} is ready`} subtitle="The budget is locked in the agent's own ledger account." />
      <Card className="border-warn/40">
        <h2 className="font-semibold text-ink">API key</h2>
        <p className="mt-1 text-sm text-warn">Shown once. Copy it now: Leash stores only a hash and cannot show it again.</p>
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-line bg-muted p-3">
          <code className="min-w-0 flex-1 break-all font-mono text-sm text-ink">{created.apiKey || "(no key returned)"}</code>
          <CopyButton text={created.apiKey} />
        </div>
      </Card>
      <Card className="space-y-4">
        <h2 className="font-semibold text-ink">Connect your agent</h2>
        <CodeBlock label="Claude Code (MCP)" code={mcp} />
        <CodeBlock label="Or call the HTTP API" code={curl} />
      </Card>
      <div className="flex flex-col gap-3 sm:flex-row">
        {created.id && <ButtonLink href={`/app/agents/${created.id}`}>Open agent page</ButtonLink>}
        <Link href="/app/agents" className="inline-flex min-h-10 items-center justify-center px-4 text-sm text-ink-soft hover:text-ink">All agents</Link>
      </div>
    </div>
  );
}
