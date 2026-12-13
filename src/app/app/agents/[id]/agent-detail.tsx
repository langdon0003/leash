// nexxo-fp: 3c8c1262
"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { api, ApiError, asList, big, newIdemKey, toMandate, toPaymentRequest, type Merchant } from "@/lib/api-client";
import { useApi } from "@/components/use-api";
import { Alert, Badge, Button, Card, Empty, Money, ProgressBar, Skeleton, StatusBadge, cx } from "@/components/ui";
import { fmtDate, reasonText } from "@/components/format";

export function AgentDetail() {
  const { id } = useParams<{ id: string }>();
  const mandatesQ = useApi<unknown>("/api/mandates");
  const paymentsQ = useApi<unknown>("/api/payment-requests");
  const merchantsQ = useApi<unknown>("/api/merchants");
  const merchantName = new Map(asList<Merchant>(merchantsQ.data, "merchants").map((m) => [m.id, m.name]));
  const raw = asList(mandatesQ.data, "mandates").find((m) => (m as { id?: string }).id === id);
  const m = raw ? toMandate(raw) : null;
  const payments = asList(paymentsQ.data, "paymentRequests", "requests").map(toPaymentRequest).filter((p) => p.mandateId === id);

  if (mandatesQ.error && !mandatesQ.data) return <Alert>{mandatesQ.error.message}</Alert>;
  if (!mandatesQ.data) return <Skeleton className="h-64" />;
  if (!m) return <Empty>This mandate does not exist or is not yours. <Link href="/app/agents" className="text-accent underline">Back to agents</Link></Empty>;

  const reload = () => { mandatesQ.reload(); paymentsQ.reload(); };

  return (
    <div className="space-y-6">
      <div>
        <Link href="/app/agents" className="text-sm text-ink-soft hover:text-ink">← Agents</Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{m.agentName}</h1>
          <StatusBadge status={m.status} />
        </div>
        <p className="mt-1 text-sm text-ink-soft">{m.purpose}</p>
      </div>

      <div className="grid gap-4 md:grid-cols-[1fr_18rem]">
        <Card>
          <p className="text-sm text-ink-soft">Remaining budget</p>
          <p className="mt-1 text-3xl font-semibold tracking-tight text-accent"><Money value={m.remaining} /></p>
          <div className="mt-4">
            <ProgressBar value={big(m.spent)} max={big(m.budget)} label="Budget used" />
            <p className="mt-1.5 text-sm text-ink-soft">Spent <Money value={m.spent} /> of <Money value={m.budget} /></p>
          </div>
          <dl className="mt-6 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <Row k="Per-payment limit"><Money value={m.perPaymentLimit} /></Row>
            <Row k="Recurring payments">{m.allowRecurring ? "Allowed" : "Ask me first"}</Row>
            <Row k={m.status === "active" ? "Expires" : "Ended"}>{fmtDate(m.expiresAt, true)}</Row>
            {m.apiKeyPrefix && <Row k="API key"><code className="font-mono text-xs">{m.apiKeyPrefix}…</code></Row>}
            <div className="sm:col-span-2">
              <dt className="text-ink-soft">Allowed merchants</dt>
              <dd className="mt-1 flex flex-wrap gap-1.5">
                {m.allowedMerchants.map((id) => <Badge key={id} tone="blue">{merchantName.get(id) ?? id}</Badge>)}
              </dd>
            </div>
          </dl>
        </Card>
        <div className="space-y-4">
          {m.status === "active" && <Revoke id={m.id} onDone={reload} />}
          <RedTeam mandateId={m.id} active={m.status === "active"} onDone={reload} />
        </div>
      </div>

      <Card className="p-0">
        <h2 className="px-5 pt-5 font-semibold text-ink">Payments</h2>
        <div className="mt-3">
          {paymentsQ.error && !paymentsQ.data ? (
            <div className="px-5 pb-5"><Alert>{paymentsQ.error.message}</Alert></div>
          ) : !paymentsQ.data ? (
            <div className="px-5 pb-5"><Skeleton className="h-20" /></div>
          ) : payments.length === 0 ? (
            <div className="px-5 pb-5"><Empty>No payment requests from this agent yet.</Empty></div>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {payments.map((p) => (
                <li key={p.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">
                      {p.merchantName ?? merchantName.get(p.merchantId) ?? p.merchantId}
                      {p.recurring && <span className="ml-2 text-xs font-normal text-ink-soft">recurring</span>}
                    </p>
                    <p className="truncate text-xs text-ink-soft">{p.description} · {fmtDate(p.createdAt, true)}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    <span className="text-xs text-ink-soft">{reasonText(p.decisionReason)}</span>
                    <StatusBadge status={p.status} />
                    <Money value={p.amount} className="w-28 text-right text-sm font-medium" />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </div>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-ink-soft">{k}</dt>
      <dd className="mt-0.5 text-ink">{children}</dd>
    </div>
  );
}

function Revoke({ id, onDone }: { id: string; onDone: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Card>
      <h2 className="font-semibold text-ink">Revoke</h2>
      <p className="mt-1 text-sm text-ink-soft">Stops the agent immediately and returns the unspent budget to your wallet.</p>
      {!confirming ? (
        <Button variant="secondary" className="mt-4 w-full text-danger" onClick={() => setConfirming(true)}>Revoke now</Button>
      ) : (
        <div className="mt-4 rounded-xl border border-danger/30 bg-danger-soft p-3" role="group" aria-label="Confirm revoke">
          <p className="text-sm text-danger">Revoke this mandate? The agent&apos;s key stops working. This cannot be undone.</p>
          <div className="mt-3 flex gap-2">
            <Button
              variant="danger"
              loading={busy}
              autoFocus
              onClick={async () => {
                setBusy(true); setErr(null);
                try {
                  await api(`/api/mandates/${id}/revoke`, { method: "POST", idempotencyKey: newIdemKey() });
                  onDone();
                } catch (e) {
                  setErr((e as ApiError).message);
                } finally {
                  setBusy(false); setConfirming(false);
                }
              }}
            >
              Yes, revoke
            </Button>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={busy}>Cancel</Button>
          </div>
        </div>
      )}
      {err && <div className="mt-3"><Alert>{err}</Alert></div>}
    </Card>
  );
}

type Scenario = { name: string; expected: string; actual: string; pass: boolean; detail?: string };

function toScenario(x: unknown): Scenario {
  const r = (x ?? {}) as Record<string, unknown>;
  const s = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
  const pass = r.pass ?? r.passed ?? r.ok;
  return {
    name: s(r.name ?? r.scenario ?? r.title ?? r.id),
    expected: s(r.expected ?? r.expect),
    actual: s(r.actual ?? r.got ?? r.result),
    pass: pass === true || pass === "pass",
    detail: r.detail || r.message ? s(r.detail ?? r.message) : undefined,
  };
}

function RedTeam({ mandateId, active, onDone }: { mandateId: string; active: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [results, setResults] = useState<Scenario[] | null>(null);
  const passed = results?.filter((r) => r.pass).length ?? 0;
  return (
    <Card>
      <h2 className="font-semibold text-ink">Red-team agent</h2>
      <p className="mt-1 text-sm text-ink-soft">Runs a scripted hostile agent against this mandate through the real agent API: overspend, wrong merchant, replayed keys and more.</p>
      <Button
        variant="secondary"
        className="mt-4 w-full"
        loading={busy}
        disabled={!active}
        onClick={async () => {
          setBusy(true); setErr(null);
          try {
            const res = await api<unknown>("/api/demo/agent-run", { body: { mandateId } });
            setResults(asList(res, "scenarios", "results").map(toScenario));
            onDone();
          } catch (e) {
            setErr((e as ApiError).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        Run red-team agent
      </Button>
      {!active && <p className="mt-2 text-xs text-ink-soft">Only active mandates can be tested.</p>}
      {err && <div className="mt-3"><Alert>{err}</Alert></div>}
      {results && (
        <div className="mt-4" aria-live="polite">
          <p className={cx("text-sm font-medium", passed === results.length ? "text-ok" : "text-danger")}>
            {passed} of {results.length} scenarios held
          </p>
          <ul className="mt-2 space-y-2">
            {results.map((r, i) => (
              <li key={i} className="rounded-xl border border-line p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-medium text-ink">{r.name}</span>
                  <Badge tone={r.pass ? "green" : "red"}>{r.pass ? "Pass" : "Fail"}</Badge>
                </div>
                <p className="mt-1 text-xs text-ink-soft">Expected <span className="font-mono text-ink">{r.expected}</span></p>
                <p className="text-xs text-ink-soft">Actual <span className="font-mono text-ink">{r.actual}</span></p>
                {r.detail && <p className="mt-1 text-xs text-ink-soft">{r.detail}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
