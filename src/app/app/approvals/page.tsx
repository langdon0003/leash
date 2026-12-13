// nexxo-fp: 24addd7a
"use client";
import { useState } from "react";
import { startAuthentication, WebAuthnError } from "@simplewebauthn/browser";
import type { PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { api, ApiError, newIdemKey, type PaymentRequest, type PaymentRequestResponse, type PaymentRequestsResponse } from "@/lib/api-client";
import { useApi } from "@/components/use-api";
import { Alert, Badge, Button, Card, Empty, Money, PageHeader, Skeleton } from "@/components/ui";
import { fmtDate, reasonText } from "@/components/format";

export default function ApprovalsPage() {
  const q = useApi<PaymentRequestsResponse>("/api/payment-requests?status=pending_approval");
  // The decided request returned by approve/decline, shown in place of the buttons.
  const [decided, setDecided] = useState<Record<string, PaymentRequest>>({});
  const items = q.data?.requests ?? [];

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
              <Request p={p} decided={decided[p.id]} onDecided={(r) => setDecided((d) => ({ ...d, [p.id]: r }))} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Request({ p, decided, onDecided }: { p: PaymentRequest; decided?: PaymentRequest; onDecided: (r: PaymentRequest) => void }) {
  const [busy, setBusy] = useState<"approve" | "decline" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function approve() {
    setBusy("approve"); setErr(null);
    try {
      const optionsJSON = await api<PublicKeyCredentialRequestOptionsJSON>(`/api/payment-requests/${p.id}/approve/options`, { method: "POST" });
      const assertion = await startAuthentication({ optionsJSON });
      const res = await api<PaymentRequestResponse>(`/api/payment-requests/${p.id}/approve/verify`, { body: assertion, idempotencyKey: newIdemKey() });
      onDecided(res.request);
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
      const res = await api<PaymentRequestResponse>(`/api/payment-requests/${p.id}/decline`, { method: "POST" });
      onDecided(res.request);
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
          <p className="text-sm text-ink-soft">{p.agentName} wants to pay</p>
          <p className="mt-0.5 text-lg font-semibold text-ink">{p.merchantName}</p>
          <p className="text-sm text-ink-soft">{p.description}{p.recurring ? " · recurring" : ""} · {fmtDate(p.createdAt, true)}</p>
        </div>
        <Money value={p.amount} className="text-2xl font-semibold tracking-tight text-ink" />
      </div>
      <div className="mt-3">
        <Badge tone="amber">{reasonText(p.decisionReason)}</Badge>
      </div>
      {decided ? (
        <div className="mt-4"><Outcome r={decided} /></div>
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

function Outcome({ r }: { r: PaymentRequest }) {
  if (r.status === "completed") return <Alert tone="green">Approved and paid.</Alert>;
  if (r.status === "rejected") return <Alert tone="blue">Declined. The agent was told no.</Alert>;
  // "declined": approved by you, but the mandate could no longer pay (budget ran out, revoked or expired).
  return <Alert>Not paid: {reasonText(r.decisionReason).toLowerCase()}. Nothing was charged.</Alert>;
}
