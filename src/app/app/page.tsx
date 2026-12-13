// nexxo-fp: ea685d63
"use client";
import Link from "next/link";
import { Fragment, useState } from "react";
import { api, ApiError, asList, big, newIdemKey, toHistoryTx, toPaymentRequest, type Wallet } from "@/lib/api-client";
import { formatVND, parseAmount } from "@/lib/money";
import { useApi } from "@/components/use-api";
import { Alert, Button, Card, Empty, Money, PageHeader, Skeleton, cx } from "@/components/ui";
import { fmtDate, txKindText } from "@/components/format";

export default function DashboardPage() {
  const wallet = useApi<Wallet>("/api/wallet");
  const history = useApi<unknown>("/api/wallet/history");
  const pending = useApi<unknown>("/api/payment-requests?status=pending_approval");
  const pendingCount = asList(pending.data, "paymentRequests", "requests").map(toPaymentRequest).filter((p) => p.status === "pending_approval").length;
  const refresh = () => { wallet.reload(); history.reload(); };

  return (
    <div className="space-y-6">
      <PageHeader title="Wallet" subtitle="Money you hold, and money locked for your agents." />

      {pendingCount > 0 && (
        <Link href="/app/approvals" className="flex items-center justify-between gap-3 rounded-2xl border border-warn/30 bg-warn-soft px-5 py-4 text-warn hover:border-warn/60">
          <span className="text-sm font-medium">
            {pendingCount === 1 ? "1 payment is waiting for your approval" : `${pendingCount} payments are waiting for your approval`}
          </span>
          <span aria-hidden className="text-sm">Review →</span>
        </Link>
      )}

      <Balances wallet={wallet.data} error={wallet.error} />

      <div className="grid gap-4 md:grid-cols-2">
        <TopUp onDone={refresh} />
        <Chaos onDone={refresh} />
      </div>

      <History data={history.data} loading={history.loading} error={history.error} />
    </div>
  );
}

function Balances({ wallet, error }: { wallet?: Wallet; error?: ApiError }) {
  if (error && !wallet) return <Alert>{error.message}</Alert>;
  const items = [
    { label: "Available in wallet", value: wallet?.walletBalance, note: "Free to top up agents" },
    { label: "Locked in mandates", value: wallet?.lockedInMandates, note: "Reserved for agents, cannot be overspent" },
    { label: "Total", value: wallet?.total, note: "Wallet + locked" },
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      {items.map((i, idx) => (
        <Card key={i.label} className={cx(idx === 0 && "border-accent/30")}>
          <p className="text-sm text-ink-soft">{i.label}</p>
          {wallet ? (
            <p className={cx("mt-2 text-2xl font-semibold tracking-tight", idx === 0 ? "text-accent" : "text-ink")}>
              <Money value={i.value} />
            </p>
          ) : (
            <Skeleton className="mt-3 h-7 w-32" />
          )}
          <p className="mt-1 text-xs text-ink-soft">{i.note}</p>
        </Card>
      ))}
    </div>
  );
}

const PRESETS = ["500000", "2000000"];
const MAX_TOPUP = BigInt(50_000_000);

function TopUp({ onDone }: { onDone: () => void }) {
  const [choice, setChoice] = useState<string>(PRESETS[0]);
  const [custom, setCustom] = useState("");
  // One key per submission attempt; kept after a failed attempt so "Try again" replays safely.
  const [attempt, setAttempt] = useState<{ key: string; amount: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "green" | "red"; text: string; retry?: boolean } | null>(null);

  const raw = choice === "custom" ? custom.replace(/\D/g, "").replace(/^0+/, "") : choice;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    let amount: bigint;
    try {
      amount = parseAmount(raw);
    } catch {
      setMsg({ tone: "red", text: "Enter a whole amount in đồng, e.g. 500.000." });
      return;
    }
    if (amount > MAX_TOPUP) {
      setMsg({ tone: "red", text: `Top-ups are limited to ${formatVND(MAX_TOPUP)} each.` });
      return;
    }
    const a = attempt && attempt.amount === raw ? attempt : { key: newIdemKey(), amount: raw };
    setAttempt(a);
    setBusy(true);
    setMsg(null);
    try {
      await api("/api/wallet/topup", { body: { amount: raw }, idempotencyKey: a.key });
      setAttempt(null);
      setMsg({ tone: "green", text: `Added ${formatVND(amount)} to your wallet.` });
      onDone();
    } catch (err) {
      const e2 = err as ApiError;
      const retryable = e2.status === 0 || e2.status >= 500;
      if (!retryable) setAttempt(null);
      setMsg({ tone: "red", text: e2.message, retry: retryable });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="font-semibold text-ink">Top up</h2>
      <p className="mt-1 text-sm text-ink-soft">Demo funds. Each request carries an Idempotency-Key, so a retry never pays twice.</p>
      <form onSubmit={submit} className="mt-4 space-y-4">
        <fieldset>
          <legend className="sr-only">Amount</legend>
          <div className="grid grid-cols-3 gap-2">
            {[...PRESETS, "custom"].map((p) => (
              <label key={p} className={cx("flex min-h-10 cursor-pointer items-center justify-center rounded-xl border px-2 text-sm font-medium has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent", choice === p ? "border-accent bg-accent-soft text-accent" : "border-line text-ink hover:bg-muted")}>
                <input type="radio" name="preset" value={p} checked={choice === p} onChange={() => { setChoice(p); setMsg(null); }} className="sr-only" />
                {p === "custom" ? "Custom" : <span className="tabular-nums">{formatVND(BigInt(p))}</span>}
              </label>
            ))}
          </div>
        </fieldset>
        {choice === "custom" && (
          <div>
            <label htmlFor="topup-custom" className="text-sm font-medium text-ink">Custom amount (₫)</label>
            <input
              id="topup-custom"
              inputMode="numeric"
              autoComplete="off"
              placeholder="1.000.000"
              value={custom ? formatVND(BigInt(custom.replace(/\D/g, "") || "0")).replace(" ₫", "") : ""}
              onChange={(e) => setCustom(e.target.value.replace(/\D/g, "").slice(0, 12))}
              className="mt-1 w-full rounded-xl border border-line bg-surface px-3 py-2 tabular-nums"
            />
          </div>
        )}
        <Button type="submit" loading={busy} className="w-full">
          {msg?.retry ? "Try again" : "Add funds"}
        </Button>
        {msg && <Alert tone={msg.tone}>{msg.text}{msg.retry && " Retrying reuses the same key."}</Alert>}
      </form>
    </Card>
  );
}

type ChaosResult = { sent: number; applied: number; replayed: number; balanceBefore: string; balanceAfter: string };

function Chaos({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<ChaosResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Card>
      <h2 className="font-semibold text-ink">Chaos test</h2>
      <p className="mt-1 text-sm text-ink-soft">
        Fires 50 identical top-ups of 1.000 ₫ at the same moment, all with one Idempotency-Key. Exactly one should land.
      </p>
      <Button
        variant="secondary"
        className="mt-4 w-full"
        loading={busy}
        onClick={async () => {
          setBusy(true); setErr(null);
          try {
            setRes(await api<ChaosResult>("/api/demo/chaos", { method: "POST" }));
            onDone();
          } catch (e) {
            setErr((e as ApiError).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        Run chaos test
      </Button>
      {err && <div className="mt-4"><Alert>{err}</Alert></div>}
      {res && (
        <div className="mt-4 rounded-xl border border-line bg-muted p-4" aria-live="polite">
          <p className="text-base font-semibold tabular-nums text-ink">
            {res.sent} sent · {res.applied} applied · {res.replayed} replayed
          </p>
          <p className="mt-1 text-sm text-ink-soft">
            Balance <Money value={res.balanceBefore} /> → <Money value={res.balanceAfter} />{" "}
            (<Money value={(big(res.balanceAfter) - big(res.balanceBefore)).toString()} signed />)
          </p>
          <p className={cx("mt-2 text-sm font-medium", res.applied === 1 ? "text-ok" : "text-danger")}>
            {res.applied === 1 ? "Charged exactly once." : "Unexpected: more than one request applied."}
          </p>
        </div>
      )}
    </Card>
  );
}

function History({ data, loading, error }: { data: unknown; loading: boolean; error?: ApiError }) {
  const [open, setOpen] = useState<string | null>(null);
  const txs = asList(data, "transactions", "history").map(toHistoryTx);
  return (
    <Card className="p-0">
      <div className="px-5 pt-5">
        <h2 className="font-semibold text-ink">Ledger history</h2>
        <p className="mt-1 text-sm text-ink-soft">Every movement in your wallet and your agents&apos; accounts. Open a row to see its double entries and hash.</p>
      </div>
      <div className="mt-4">
        {error && !data ? (
          <div className="px-5 pb-5"><Alert>{error.message}</Alert></div>
        ) : loading && !data ? (
          <div className="space-y-2 px-5 pb-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : txs.length === 0 ? (
          <div className="px-5 pb-5"><Empty>No movements yet. Top up to get started.</Empty></div>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-y border-line bg-muted text-left text-xs text-ink-soft">
              <tr>
                <th scope="col" className="px-5 py-2 font-medium">#</th>
                <th scope="col" className="py-2 font-medium">What</th>
                <th scope="col" className="hidden py-2 font-medium sm:table-cell">When</th>
                <th scope="col" className="px-5 py-2 text-right font-medium">Entries</th>
              </tr>
            </thead>
            <tbody>
              {txs.map((t) => {
                const isOpen = open === t.id;
                const moved = t.legs.reduce((s, l) => { const a = big(l.amount); return a > BigInt(0) ? s + a : s; }, BigInt(0));
                return (
                  <Fragment key={t.id}>
                    <tr className="border-b border-line">
                      <td className="px-5 py-3 align-top tabular-nums text-ink-soft">{t.seq}</td>
                      <td className="py-3 align-top">
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-controls={`tx-${t.id}`}
                          onClick={() => setOpen(isOpen ? null : t.id)}
                          className="text-left font-medium text-ink hover:text-accent"
                        >
                          <span aria-hidden className={cx("mr-1 inline-block transition-transform", isOpen && "rotate-90")}>›</span>
                          {txKindText(t.kind)}
                        </button>
                        {t.memo && <p className="text-xs text-ink-soft">{t.memo}</p>}
                        <p className="text-xs text-ink-soft sm:hidden">{fmtDate(t.createdAt, true)}</p>
                      </td>
                      <td className="hidden py-3 align-top text-ink-soft sm:table-cell">{fmtDate(t.createdAt, true)}</td>
                      <td className="px-5 py-3 text-right align-top font-medium"><Money value={moved} /></td>
                    </tr>
                    {isOpen && (
                      <tr id={`tx-${t.id}`} className="border-b border-line bg-muted/60">
                        <td colSpan={4} className="px-5 py-3">
                          <ul className="space-y-1">
                            {t.legs.map((l, i) => (
                              <li key={i} className="flex justify-between gap-4">
                                <span className="truncate text-ink-soft">{l.accountName}</span>
                                <Money value={l.amount} signed className={big(l.amount) < BigInt(0) ? "text-danger" : "text-ok"} />
                              </li>
                            ))}
                          </ul>
                          <p className="mt-2 font-mono text-xs text-ink-soft">
                            hash <span title={t.hash}>{t.hash.slice(0, 16)}…</span>
                          </p>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </Card>
  );
}
