// nexxo-fp: 1ef1a18d
import Link from "next/link";

export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2 font-semibold tracking-tight text-ink">
      <svg aria-hidden width="22" height="22" viewBox="0 0 24 24" fill="none" className="text-accent">
        <circle cx="7" cy="7" r="4" stroke="currentColor" strokeWidth="2.2" />
        <path d="M10 10l9 9M15 19h4v-4" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      Leash
    </Link>
  );
}
