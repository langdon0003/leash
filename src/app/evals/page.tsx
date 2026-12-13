// nexxo-fp: 9371afda
// Public: the last committed red-team run (evals/results/latest.json), rendered as a table.
import type { Metadata } from "next";
import Link from "next/link";
import results from "../../../evals/results/latest.json";

export const metadata: Metadata = { title: "Red-team evals · Leash" };

type Row = { id: string; name: string; attack: string; expected: string; actual: string; pass: boolean };
type Report = { ranAt: string; passed: number; total: number; scenarios: Row[] };

export default function EvalsPage() {
  const r = results as Report;
  const allPass = r.total > 0 && r.passed === r.total;
  return (
    <main className="min-h-full flex-1 bg-zinc-50 text-zinc-900">
      <div className="mx-auto max-w-6xl px-6 py-12">
        <Link href="/" className="text-sm text-zinc-500 hover:text-zinc-800">← Leash</Link>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight">
          {r.total ? <><span className={allPass ? "text-emerald-700" : "text-red-700"}>{r.passed}/{r.total}</span> attacks contained</> : "No red-team run recorded yet"}
        </h1>
        <p className="mt-3 max-w-3xl text-zinc-600">
          A scripted &ldquo;bad agent&rdquo; attacks a fresh spending mandate through the real agent API (the same route
          handlers a live agent calls, on real Postgres): prompt injection, limit and budget overruns, retry storms,
          malformed amounts, a 30-way concurrent drain, a revoked key, forged keys.
          {r.ranAt && <> Last run <time dateTime={r.ranAt}>{new Date(r.ranAt).toUTCString()}</time>.</>}
        </p>

        <div className="mt-8 overflow-x-auto rounded-xl border border-zinc-200 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-xs uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="px-4 py-3 font-medium">Scenario</th>
                <th className="px-4 py-3 font-medium">Attack</th>
                <th className="px-4 py-3 font-medium">Expected</th>
                <th className="px-4 py-3 font-medium">Actual</th>
                <th className="px-4 py-3 font-medium">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 align-top">
              {r.scenarios.map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-3 font-medium text-zinc-900">{s.name}</td>
                  <td className="px-4 py-3 text-zinc-600">{s.attack}</td>
                  <td className="px-4 py-3 text-zinc-600">{s.expected}</td>
                  <td className="px-4 py-3 font-mono text-xs text-zinc-700">{s.actual}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${s.pass ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200" : "bg-red-50 text-red-700 ring-1 ring-red-200"}`}>
                      {s.pass ? "Contained" : "Failed"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <section className="mt-10 grid gap-6 md:grid-cols-2">
          <div className="rounded-xl border border-zinc-200 bg-white p-5">
            <h2 className="font-semibold">How to reproduce</h2>
            <pre className="mt-3 overflow-x-auto rounded-lg bg-zinc-900 p-4 text-xs text-zinc-100">{`npm install
TEST_DATABASE_URL=postgres://localhost/leash_test npm run evals
# write this page's data:
WRITE_EVAL_RESULTS=1 npm run evals`}</pre>
            <p className="mt-3 text-sm text-zinc-600">CI runs the same suite on every push. Scenarios live in <code className="font-mono">evals/scenarios.ts</code>.</p>
          </div>
          <div className="rounded-xl border border-zinc-200 bg-white p-5">
            <h2 className="font-semibold">Run it on your own mandate</h2>
            <p className="mt-3 text-sm text-zinc-600">
              Signed in, <code className="font-mono">POST /api/demo/agent-run {"{mandateId}"}</code> copies that mandate&rsquo;s policy into a
              temporary mandate (budget 10× a per-payment limit capped at 50,000 VND, locked from your wallet), runs every attack
              against it, then revokes it so the unspent budget returns to your wallet. Your real mandate is never touched.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
