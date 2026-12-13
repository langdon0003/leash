// nexxo-fp: 939a71b8
"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
} from "@simplewebauthn/browser";

const noSubscribe = () => () => {};

type Step = "start" | "code" | "add-passkey";

async function post<T = Record<string, unknown>>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message ?? `Request failed (${res.status})`);
  return data as T;
}

/** WebAuthn cancellations are normal user actions, not errors worth shouting about. */
function webauthnMessage(e: unknown): string | null {
  const name = (e as { name?: string })?.name;
  const code = (e as { code?: string })?.code;
  if (name === "AbortError" || code === "ERROR_CEREMONY_ABORTED") return null;
  if (name === "NotAllowedError") return "Passkey prompt was closed or timed out. Try again, or use an email code.";
  if (name === "InvalidStateError") return "This device already has a passkey for your account.";
  return e instanceof Error ? e.message : "Something went wrong with the passkey.";
}

export default function LoginClient({ next }: { next: string }) {
  const [step, setStep] = useState<Step>("start");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const supported = useSyncExternalStore(noSubscribe, browserSupportsWebAuthn, () => true);
  const codeRef = useRef<HTMLInputElement>(null);

  const done = () => window.location.assign(next);

  async function finishPasskeyLogin(useBrowserAutofill: boolean) {
    const optionsJSON = await post("/api/auth/passkey/login/options");
    const resp = await startAuthentication({ optionsJSON: optionsJSON as never, useBrowserAutofill });
    setBusy(true);
    await post("/api/auth/passkey/login/verify", resp);
    done();
  }

  // Conditional UI: passkeys show up in the email field's autofill menu.
  useEffect(() => {
    if (!browserSupportsWebAuthn()) return;
    let cancelled = false;
    browserSupportsWebAuthnAutofill().then((ok) => {
      if (!ok || cancelled) return;
      finishPasskeyLogin(true).catch((e) => {
        if (cancelled) return;
        setBusy(false);
        const m = webauthnMessage(e);
        if (m && !/closed or timed out/.test(m)) setError(m);
      });
    });
    return () => { cancelled = true; WebAuthnAbortService.cancelCeremony(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function passkeyButton() {
    setError(null); setInfo(null);
    try {
      await finishPasskeyLogin(false); // aborts the pending autofill request automatically
    } catch (e) {
      setBusy(false);
      const m = webauthnMessage(e);
      if (m) setError(m);
    }
  }

  async function requestCode(e?: React.FormEvent) {
    e?.preventDefault();
    setError(null); setInfo(null); setBusy(true);
    try {
      await post("/api/auth/otp/request", { email });
      WebAuthnAbortService.cancelCeremony();
      setStep("code");
      setInfo(`We sent a 6-digit code to ${email.trim()}.`);
      setTimeout(() => codeRef.current?.focus(), 0);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null); setBusy(true);
    try {
      const r = await post<{ hasPasskey: boolean }>("/api/auth/otp/verify", { email, code });
      if (r.hasPasskey || !supported) return done();
      setInfo(null);
      setStep("add-passkey");
      setBusy(false);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  async function addPasskey() {
    setError(null); setBusy(true);
    try {
      const optionsJSON = await post("/api/auth/passkey/register/options");
      const resp = await startRegistration({ optionsJSON: optionsJSON as never });
      await post("/api/auth/passkey/register/verify", resp);
      done();
    } catch (e) {
      setBusy(false);
      const m = webauthnMessage(e);
      setError(m ?? "Cancelled. You can add a passkey later in settings.");
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-50 px-4 py-12 dark:bg-zinc-950">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <Link href="/" className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">Leash</Link>
          <p className="mt-1 text-sm text-zinc-500">Sign in to your wallet · <span lang="vi">Đăng nhập ví của bạn</span></p>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          {step === "start" && (
            <>
              {supported && (
                <>
                  <button
                    type="button"
                    onClick={passkeyButton}
                    disabled={busy}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-zinc-900 px-4 py-3 text-sm font-medium text-white transition hover:bg-zinc-700 disabled:opacity-50 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
                  >
                    <KeyIcon /> Sign in with passkey
                  </button>
                  <div className="my-5 flex items-center gap-3 text-xs text-zinc-400">
                    <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" /> or <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
                  </div>
                </>
              )}
              <form onSubmit={requestCode} className="space-y-3">
                <label htmlFor="email" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300">Email</label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  required
                  inputMode="email"
                  autoComplete="username webauthn"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-base outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 dark:border-zinc-700 dark:bg-zinc-950 dark:focus:border-zinc-300"
                />
                <button
                  type="submit"
                  disabled={busy || !email}
                  className="w-full rounded-xl border border-zinc-300 px-4 py-2.5 text-sm font-medium text-zinc-900 transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-100 dark:hover:bg-zinc-800"
                >
                  {busy ? "Sending…" : "Email me a code"}
                </button>
              </form>
            </>
          )}

          {step === "code" && (
            <form onSubmit={verifyCode} className="space-y-3">
              <label htmlFor="code" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300">6-digit code</label>
              <input
                ref={codeRef}
                id="code"
                name="code"
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-center font-mono text-2xl tracking-[0.5em] outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 dark:border-zinc-700 dark:bg-zinc-950"
              />
              <button
                type="submit"
                disabled={busy || code.length !== 6}
                className="w-full rounded-xl bg-zinc-900 px-4 py-3 text-sm font-medium text-white transition hover:bg-zinc-700 disabled:opacity-50 dark:bg-white dark:text-zinc-900"
              >
                {busy ? "Checking…" : "Sign in"}
              </button>
              <div className="flex justify-between text-sm">
                <button type="button" onClick={() => { setStep("start"); setCode(""); setError(null); setInfo(null); }} className="text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100">
                  Change email
                </button>
                <button type="button" disabled={busy} onClick={() => requestCode()} className="text-zinc-500 hover:text-zinc-900 disabled:opacity-50 dark:hover:text-zinc-100">
                  Resend code
                </button>
              </div>
            </form>
          )}

          {step === "add-passkey" && (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-zinc-100 dark:bg-zinc-800"><KeyIcon /></div>
              <div>
                <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">Add a passkey for one-tap sign-in</h2>
                <p className="mt-1 text-sm text-zinc-500">Use Face ID, Touch ID or your device PIN. You will also need it to approve agent payments.</p>
              </div>
              <button
                type="button"
                onClick={addPasskey}
                disabled={busy}
                className="w-full rounded-xl bg-zinc-900 px-4 py-3 text-sm font-medium text-white transition hover:bg-zinc-700 disabled:opacity-50 dark:bg-white dark:text-zinc-900"
              >
                {busy ? "Waiting for your device…" : "Add a passkey"}
              </button>
              <button type="button" onClick={done} className="text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100">
                Skip for now
              </button>
            </div>
          )}

          <div aria-live="polite" className="mt-4 space-y-2 empty:hidden">
            {info && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{info}</p>}
            {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">{error}</p>}
          </div>
        </div>

        {!supported && step === "start" && (
          <p className="mt-4 text-center text-xs text-zinc-500">This browser does not support passkeys. Use an email code instead.</p>
        )}
      </div>
    </main>
  );
}

function KeyIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="7.5" cy="15.5" r="4.5" /><path d="m10.7 12.3 9.8-9.8M17 6l3 3M14.5 8.5l2 2" />
    </svg>
  );
}
