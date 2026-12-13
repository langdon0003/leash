// nexxo-fp: 3a7f06ae
import type { ButtonHTMLAttributes, ReactNode } from "react";
import Link from "next/link";
import { formatVND } from "@/lib/money";
import { big } from "@/lib/api-client";

export function cx(...c: Array<string | false | null | undefined>) {
  return c.filter(Boolean).join(" ");
}

/** VND amount in tabular numerals, e.g. "1.250.000 ₫". `signed` adds a + for positive values. */
export function Money({ value, signed, className }: { value: string | bigint | null | undefined; signed?: boolean; className?: string }) {
  const v = big(value);
  const text = signed && v > BigInt(0) ? `+${formatVND(v)}` : formatVND(v);
  return <span className={cx("tabular-nums whitespace-nowrap", className)}>{text}</span>;
}

export function Card({ children, className, as: Tag = "section" }: { children: ReactNode; className?: string; as?: "section" | "div" | "article" }) {
  return <Tag className={cx("rounded-2xl border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]", className)}>{children}</Tag>;
}

type Variant = "primary" | "secondary" | "ghost" | "danger";
const variants: Record<Variant, string> = {
  primary: "bg-accent text-white hover:bg-accent-strong",
  secondary: "border border-line bg-surface text-ink hover:bg-muted",
  ghost: "text-accent hover:bg-accent-soft",
  danger: "bg-danger text-white hover:bg-danger-strong",
};
const base =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50";

export function Button({ variant = "primary", className, loading, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  return (
    <button {...rest} disabled={rest.disabled || loading} aria-busy={loading || undefined} className={cx(base, variants[variant], className)}>
      {loading && <Spinner />}
      {children}
    </button>
  );
}

export function ButtonLink({ href, variant = "primary", className, children }: { href: string; variant?: Variant; className?: string; children: ReactNode }) {
  return <Link href={href} className={cx(base, variants[variant], className)}>{children}</Link>;
}

export function Spinner() {
  return <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" />;
}

type Tone = "green" | "amber" | "red" | "gray" | "blue";
const tones: Record<Tone, string> = {
  green: "bg-ok-soft text-ok ring-ok/20",
  amber: "bg-warn-soft text-warn ring-warn/20",
  red: "bg-danger-soft text-danger ring-danger/20",
  gray: "bg-muted text-ink-soft ring-line",
  blue: "bg-accent-soft text-accent ring-accent/20",
};

export function Badge({ tone = "gray", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", tones[tone])}>{children}</span>;
}

const statusTone: Record<string, Tone> = {
  active: "green", completed: "green", approved: "green", pass: "green",
  pending_approval: "amber", pending: "amber",
  revoked: "gray", expired: "gray",
  declined: "red", rejected: "red", fail: "red",
};
const statusLabel: Record<string, string> = {
  pending_approval: "Waiting for you", rejected: "Declined by you", declined: "Blocked",
};

export function StatusBadge({ status }: { status: string }) {
  const label = statusLabel[status] ?? status.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  return <Badge tone={statusTone[status] ?? "gray"}>{label}</Badge>;
}

export function ProgressBar({ value, max, label }: { value: bigint; max: bigint; label: string }) {
  const pct = max > BigInt(0) ? Number((value * BigInt(1000)) / max) / 10 : 0;
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clamped)} className="h-2 w-full overflow-hidden rounded-full bg-muted">
      <div className={cx("h-full rounded-full", clamped >= 90 ? "bg-warn" : "bg-accent")} style={{ width: `${clamped}%` }} />
    </div>
  );
}

export function Alert({ tone = "red", children }: { tone?: "red" | "amber" | "green" | "blue"; children: ReactNode }) {
  const t = { red: "border-danger/30 bg-danger-soft text-danger", amber: "border-warn/30 bg-warn-soft text-warn", green: "border-ok/30 bg-ok-soft text-ok", blue: "border-accent/30 bg-accent-soft text-accent" }[tone];
  return <div role={tone === "red" ? "alert" : "status"} className={cx("rounded-xl border px-4 py-3 text-sm", t)}>{children}</div>;
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-soft">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx("animate-pulse rounded-lg bg-muted", className)} />;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-ink-soft">{children}</p>;
}
