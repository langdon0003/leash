// nexxo-fp: eb6b6d21
import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getUser } from "@/auth/session";
import LoginClient from "./login-client";

export const metadata: Metadata = { title: "Sign in · Leash" };

type SP = Promise<Record<string, string | string[] | undefined>>;

/** Only same-site relative paths, never "//evil.com". */
function safeNext(v: string | string[] | undefined): string {
  const s = Array.isArray(v) ? v[0] : v;
  return s && s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") ? s : "/app";
}

async function Login({ searchParams }: { searchParams: SP }) {
  const next = safeNext((await searchParams).next);
  if (await getUser()) redirect(next);
  return <LoginClient next={next} />;
}

export default function LoginPage({ searchParams }: { searchParams: SP }) {
  return (
    <Suspense fallback={<main className="min-h-screen bg-zinc-50 dark:bg-zinc-950" />}>
      <Login searchParams={searchParams} />
    </Suspense>
  );
}
