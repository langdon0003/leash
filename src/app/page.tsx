// nexxo-fp: 4d65d551
import Link from "next/link";
import { ButtonLink } from "@/components/ui";
import { Logo } from "@/components/logo";

const POINTS = [
  {
    title: "Budget locked in the ledger",
    body: "Creating a mandate moves the budget out of your wallet into the agent's own ledger account. The agent cannot overspend: the ledger refuses, not a prompt.",
  },
  {
    title: "Your passkey for anything outside the rules",
    body: "Unknown merchant, a payment over the per-payment limit, a surprise subscription: the payment waits until you approve it with Face ID or Touch ID.",
  },
  {
    title: "Every đồng traceable",
    body: "Double-entry, append-only, hash-chained. Each movement links to the one before it, and the invariants are checked in public.",
  },
];

export default function Home() {
  const repo = process.env.NEXT_PUBLIC_REPO_URL || "https://github.com/";
  return (
    <div className="flex flex-1 flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-5">
        <Logo />
        <nav aria-label="Main" className="flex items-center gap-1 text-sm">
          <Link href="/invariants" className="hidden rounded-lg px-3 py-2 text-ink-soft hover:text-ink sm:inline">Invariants</Link>
          <Link href="/evals" className="hidden rounded-lg px-3 py-2 text-ink-soft hover:text-ink sm:inline">Evals</Link>
          <Link href="/login" className="rounded-lg px-3 py-2 font-medium text-accent hover:bg-accent-soft">Sign in</Link>
        </nav>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-5">
        <section className="py-14 sm:py-24">
          <p className="text-sm font-medium text-accent">Spending mandates for AI agents · VND</p>
          <h1 className="mt-3 max-w-2xl text-4xl font-semibold leading-tight tracking-tight text-ink sm:text-5xl">
            Give your AI agent a budget, not your card.
          </h1>
          <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-soft">
            Leash is a wallet where you set the rules once: how much, where, how often and until when. Your agent pays inside them. Everything else asks you first.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <ButtonLink href="/login" className="px-6">Get started</ButtonLink>
            <ButtonLink href="/invariants" variant="secondary">See live invariants</ButtonLink>
            <ButtonLink href="/evals" variant="ghost">Red-team evals</ButtonLink>
          </div>
        </section>

        <section aria-labelledby="how" className="pb-20">
          <h2 id="how" className="sr-only">How it works</h2>
          <ol className="grid gap-4 sm:grid-cols-3">
            {POINTS.map((p, i) => (
              <li key={p.title} className="rounded-2xl border border-line bg-surface p-6">
                <span className="flex size-8 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold tabular-nums text-accent">{i + 1}</span>
                <h3 className="mt-4 font-semibold text-ink">{p.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-soft">{p.body}</p>
              </li>
            ))}
          </ol>

          <div className="mt-6 rounded-2xl border border-line bg-surface p-6">
            <p className="text-sm text-ink-soft">Example mandate</p>
            <p className="mt-2 text-base leading-relaxed text-ink">
              <strong>Claude Travel</strong> can spend up to <span className="tabular-nums">3.000.000 ₫</span>, at most{" "}
              <span className="tabular-nums">1.500.000 ₫</span> per payment, only at SkyFly Air and StayNow Hotels, for 7 days.
              Anything else asks you first.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-2 px-5 py-6 text-sm text-ink-soft sm:flex-row sm:justify-between">
          <span>Built for the Nexxo technical test</span>
          <a href={repo} className="hover:text-ink" rel="noreferrer">Source on GitHub</a>
        </div>
      </footer>
    </div>
  );
}
