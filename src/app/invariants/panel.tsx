// nexxo-fp: 1156f49b
"use client";
import { asList } from "@/lib/api-client";
import { useApi } from "@/components/use-api";
import { Alert, Button, Card, Skeleton, cx } from "@/components/ui";

type Check = { name: string; ok: boolean; detail: string };

export function InvariantsPanel() {
  const q = useApi<unknown>("/api/invariants", { redirectOn401: false });
  const r = (q.data ?? {}) as Record<string, unknown>;
  const stamp = r.checkedAt ?? r.ranAt ?? q.at; // API time if sent, else when the result arrived
  const checks = asList<Check>(q.data, "checks", "invariants");
  const failing = checks.filter((c) => !c.ok).length;

  return (
    <div className="mt-8 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div aria-live="polite">
          {q.data ? (
            <p className={cx("text-sm font-medium", failing ? "text-danger" : "text-ok")}>
              {failing ? `${failing} of ${checks.length} checks failing` : `All ${checks.length} checks passing`}
            </p>
          ) : null}
          {stamp !== undefined && <p className="text-xs text-ink-soft">Checked {new Date(stamp as string | number).toLocaleString("en-GB")}</p>}
        </div>
        <Button variant="secondary" onClick={q.reload} loading={q.loading && !!q.data}>Re-run</Button>
      </div>
      {q.error && <Alert>{q.error.message}</Alert>}
      {!q.data && !q.error ? (
        <div className="space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-16" />)}</div>
      ) : (
        <ul className="space-y-2">
          {checks.map((c) => (
            <li key={c.name}>
              <Card as="div" className={cx("flex items-start gap-3 p-4", !c.ok && "border-danger/40")}>
                <span
                  aria-hidden
                  className={cx("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white", c.ok ? "bg-ok" : "bg-danger")}
                >
                  {c.ok ? "✓" : "!"}
                </span>
                <div className="min-w-0">
                  <p className="font-medium text-ink">
                    <span className="sr-only">{c.ok ? "Passing: " : "Failing: "}</span>
                    {c.name}
                  </p>
                  <p className="mt-0.5 break-words text-sm text-ink-soft">{c.detail}</p>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
