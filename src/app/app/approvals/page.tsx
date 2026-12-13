// nexxo-fp: 24addd7a
"use client";
import { useState } from "react";
import { startAuthentication, WebAuthnError } from "@simplewebauthn/browser";
import type { PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { api, ApiError, asList, newIdemKey, toMandate, toPaymentRequest, type Merchant, type PaymentRequest } from "@/lib/api-client";
import { useApi } from "@/components/use-api";
import { Alert, Badge, Button, Card, Empty, Money, PageHeader, Skeleton } from "@/components/ui";
import { fmtDate, reasonText } from "@/components/format";

export default function ApprovalsPage() {
  const q = useApi<unknown>("/api/payment-requests?status=pending_approval");
  const merchantsQ = useApi<unknown>("/api/merchants");
  const mandatesQ = useApi<unknown>("/api/mandates");
  const merchantName = new Map(asList<Merchant>(merchantsQ.data, "merchants").map((m) => [m.id, m.name]));
  const agentName = new Map(asList(mandatesQ.data, "mandates").map(toMandate).map((m) => [m.id, m.agentName]));
  const items = asList(q.data, "paymentRequests", "requests").map(toPaymentRequest).filter((p) => p.status === "pending_approval");
  const [done, setDone] = useState<Record<string, "approved" | "declined">>({});

  return (
    <div>
      <PageHeader title="Approvals" subtitle="Payments your agents asked for that fall outside their rules. Approving needs your passkey." />
      {q.error && !q.data ? (
        <Alert>{q.error.message}</Alert>
      ) : !q.data ? (
        <Skeleton className="h-32" />
      ) : items.length === 0 ? (
        <Empty>Nothing waiting. Payments outside an agent&apos;s rules will show up here.</Empty>
      ) : (
        <ul className="space-y-3">
          {items.map((p) => (
            <li key={p.id}>
              <Request
                p={p}
                merchant={p.merchantName ?? merchantName.get(p.merchantId) ?? p.merchantId}
                agent={p.agentName ?? agentName.get(p.mandateId) ?? "Agent"}
                outcome={done[p.id]}
                onDone={(o) => setDone((d) => ({ ...d, [p.id]: o }))}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Request({ p, merchant, agent, outcome, onDone }: {
  p: PaymentRequest; merchant: string; agent: string; outcome?: "approved" | "declined"; onDone: (o: "approved" | "declined") => void;
}) {
  const [busy, setBusy] = useState<"approve" | "decline" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function approve() {
    setBusy("approve"); setErr(null);
    try {
      const opts = await api<Record<string, unknown>>(`/api/payment-requests/${p.id}/approve/options`, { method: "POST" });
      const optionsJSON = ("challenge" in opts ? opts : (opts.options ?? opts.optionsJSON)) as PublicKeyCredentialRequestOptionsJSON;
      const assertion = await startAuthentication({ optionsJSON });
      await api(`/api/payment-requests/${p.id}/approve/verify`, { body: assertion, idempotencyKey: newIdemKey() });
      onDone("approved");
    } catch (e) {
      if (e instanceof WebAuthnError || (e instanceof Error && e.name === "NotAllowedError")) {
        setErr("Passkey check was cancelled or timed out. Nothing was paid.");
      } else {
        setErr((e as Error).message);
      }
    } finally {
      setBusy(null);
    }
  }

  async function decline() {
    setBusy("decline"); setErr(null);
    try {
      await api(`/api/payment-requests/${p.id}/decline`, { method: "POST" });
      onDone("declined");
    } catch (e) {
      setErr((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card as="article">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm text-ink-soft">{agent} wants to pay</p>
          <p className="mt-0.5 text-lg font-semibold text-ink">{merchant}</p>
          <p className="text-sm text-ink-soft">{p.description}{p.recurring ? " · recurring" : ""} · {fmtDate(p.createdAt, true)}</p>
        </div>
        <Money value={p.amount} className="text-2xl font-semibold tracking-tight text-ink" />
      </div>
      <div className="mt-3">
        <Badge tone="amber">{reasonText(p.decisionReason)}</Badge>
      </div>
      {outcome ? (
        <div className="mt-4"><Alert tone={outcome === "approved" ? "green" : "blue"}>{outcome === "approved" ? "Approved and paid." : "Declined. The agent was told no."}</Alert></div>
      ) : (
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <Button onClick={approve} loading={busy === "approve"} disabled={busy !== null}>Approve with passkey</Button>
          <Button variant="secondary" onClick={decline} loading={busy === "decline"} disabled={busy !== null}>Decline</Button>
        </div>
      )}
      {err && <div className="mt-3"><Alert>{err}</Alert></div>}
    </Card>
  );
}
