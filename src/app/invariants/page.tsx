// nexxo-fp: cc0c28d7
import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { InvariantsPanel } from "./panel";

export const metadata: Metadata = { title: "Live invariants" };

export default function InvariantsPage() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-5 py-5">
        <Logo />
        <Link href="/evals" className="rounded-lg px-3 py-2 text-sm text-ink-soft hover:text-ink">Red-team evals</Link>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-5 pb-16">
        <h1 className="mt-6 text-3xl font-semibold tracking-tight text-ink">Live invariants</h1>
        <p className="mt-2 max-w-xl text-ink-soft">
          These checks run against the production ledger every time you load this page. If money were ever created, lost or
          tampered with, one of them would turn red.
        </p>
        <InvariantsPanel />
      </main>
    </div>
  );
}
