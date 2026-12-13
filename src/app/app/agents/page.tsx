// nexxo-fp: a244089a
"use client";
import Link from "next/link";
import { big, type Mandate, type MandatesResponse } from "@/lib/api-client";
import { useApi } from "@/components/use-api";
import { Alert, ButtonLink, Card, Empty, Money, PageHeader, ProgressBar, Skeleton, StatusBadge } from "@/components/ui";
import { fmtDate } from "@/components/format";

// Temporary mandates created by "Run red-team agent" (evals/run.ts); kept out of the main list.
const isRedTeam = (m: Mandate) => m.purpose.startsWith("Automated red-team run");

export default function AgentsPage() {
  const { data, error } = useApi<MandatesResponse>("/api/mandates");
  const mandates = data?.mandates ?? [];
  const agents = mandates.filter((m) => !isRedTeam(m));
  const redTeamRuns = mandates.filter(isRedTeam);
  return (
    <div>
      <PageHeader
        title="Agents"
        subtitle="Each agent spends from its own locked budget, under the rules you set."
        action={<ButtonLink href="/app/agents/new">New agent mandate</ButtonLink>}
      />
      {error && !data ? (
        <Alert>{error.message}</Alert>
      ) : !data ? (
        <div className="space-y-3">{[0, 1].map((i) => <Skeleton key={i} className="h-28" />)}</div>
      ) : (
        <>
          {agents.length === 0 ? (
            <Empty>No agents yet. Create a mandate to give an agent its first budget.</Empty>
          ) : (
            <ul className="space-y-3">
              {agents.map((m) => <li key={m.id}><MandateCard m={m} /></li>)}
            </ul>
          )}
          {redTeamRuns.length > 0 && (
            <details className="mt-8 opacity-70">
              <summary className="cursor-pointer text-sm font-medium text-ink-soft">Red-team runs ({redTeamRuns.length})</summary>
              <ul className="mt-3 space-y-3">
                {redTeamRuns.map((m) => <li key={m.id}><MandateCard m={m} /></li>)}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}

function MandateCard({ m }: { m: Mandate }) {
  return (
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
            {m.pendingApprovals > 0 && <span className="text-warn">{m.pendingApprovals} waiting for you</span>}
          </div>
          <ProgressBar value={big(m.spent)} max={big(m.budget)} label={`${m.agentName} budget used`} />
        </div>
        <p className="mt-3 text-xs text-ink-soft">
          {m.status === "active" ? "Expires" : "Ended"} {fmtDate(m.closedAt ?? m.expiresAt)} · max <Money value={m.perPaymentLimit} /> per payment
        </p>
      </Card>
    </Link>
  );
}
