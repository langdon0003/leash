// nexxo-fp: ad58c7d2
"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api-client";
import { cx } from "./ui";

export const NAV = [
  { href: "/app", label: "Wallet" },
  { href: "/app/agents", label: "Agents" },
  { href: "/app/approvals", label: "Approvals" },
];

export function NavLinks({ active }: { active?: string | null }) {
  return (
    <>
      {NAV.map((n) => {
        const on = active === n.href || (n.href !== "/app" && !!active?.startsWith(n.href + "/"));
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={on ? "page" : undefined}
            className={cx("rounded-lg px-3 py-2 text-sm font-medium", on ? "bg-accent-soft text-accent" : "text-ink-soft hover:text-ink")}
          >
            {n.label}
          </Link>
        );
      })}
    </>
  );
}

export function ActiveNav() {
  return <NavLinks active={usePathname()} />;
}

export function SignOutButton() {
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  return (
    <button
      type="button"
      disabled={busy}
      className="rounded-lg px-3 py-2 text-sm text-ink-soft hover:text-ink disabled:opacity-50"
      onClick={async () => {
        setBusy(true);
        try {
          await api("/api/auth/logout", { method: "POST", redirectOn401: false });
        } catch {
          /* already signed out */
        }
        router.replace("/");
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}
