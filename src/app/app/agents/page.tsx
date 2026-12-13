// nexxo-fp: a244089a
"use client";
import Link from "next/link";
import { asList, big, toMandate } from "@/lib/api-client";
import { useApi } from "@/components/use-api";
import { Alert, ButtonLink, Card, Empty, Money, PageHeader, ProgressBar, Skeleton, StatusBadge } from "@/components/ui";
import { fmtDate } from "@/components/format";

export default function AgentsPage() {
  const { data, error, loading } = useApi<unknown>("/api/mandates");
  const mandates = asList(data, "mandates").map(toMandate);
  return (
    <div>
      <PageHeader
        title="Agents"
        subtitle="Each agent spends from its own locked budget, under the rules you set."
        action={<ButtonLink href="/app/agents/new">New agent mandate</ButtonLink>}
      />
      {error && !data ? (
        <Alert>{error.message}</Alert>
      ) : loading && !data ? (
        <div className="space-y-3">{[0, 1].map((i) => <Skeleton key={i} className="h-28" />)}</div>
      ) : mandates.length === 0 ? (
        <Empty>No agents yet. Create a mandate to give an agent its first budget.</Empty>
      ) : (
        <ul className="space-y-3">
          {mandates.map((m) => (
            <li key={m.id}>
              <Link href={`/app/agents/${m.id}`} className="block rounded-2xl focus-visible:outline-offset-4">
                <Card as="div" className="transition-colors hover:border-accent/40">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="truncate font-semibold text-ink">{m.agentName}</h2>
                      <p className="truncate text-sm text-ink-soft">{m.purpose}</p>
                    </div>
                    <StatusBadge status={m.status} />
                  </div>
                  <div className="mt-4">
                    <div className="mb-1.5 flex justify-between text-sm">
                      <span className="text-ink-soft">
                        Spent <Money value={m.spent} className="font-medium text-ink" /> of <Money value={m.budget} />
                      </span>
                    </div>
                    <ProgressBar value={big(m.spent)} max={big(m.budget)} label={`${m.agentName} budget used`} />
                  </div>
                  <p className="mt-3 text-xs text-ink-soft">
                    {m.status === "active" ? "Expires" : "Ended"} {fmtDate(m.expiresAt)} · max <Money value={m.perPaymentLimit} /> per payment
                  </p>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
