// nexxo-fp: 1ef1a18d
import Link from "next/link";

/** Teal tile with a leash loop and a line ending in a dot. Same paths as icon.svg. */
export function LeashMark({ size = 22 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 32 32">
      <rect width="32" height="32" rx="7" fill="#0f6b5c" />
      <circle cx="12" cy="11" r="4.6" fill="none" stroke="#ffffff" strokeWidth="2.9" />
      <path
        d="M12 15.6v4.6c0 1.8 1.6 2.8 3.4 2.8H20.2"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.9"
        strokeLinecap="round"
      />
      <circle cx="23.8" cy="23" r="2.7" fill="#ffffff" />
    </svg>
  );
}

export function Logo({
  href = "/",
  className = "",
  mark = 22,
}: {
  href?: string;
  className?: string;
  mark?: number;
}) {
  return (
    <Link href={href} className={`inline-flex items-center gap-2 font-semibold tracking-tight ${className || "text-ink"}`}>
      <LeashMark size={mark} />
      Leash
    </Link>
  );
}
