// nexxo-fp: 843fd9d6
import { Suspense } from "react";
import { Logo } from "@/components/logo";
import { ActiveNav, NavLinks, SignOutButton } from "@/components/app-nav";

export default function AppLayout({ children }: LayoutProps<"/app">) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-10 border-b border-line bg-surface/90 backdrop-blur">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3">
          <Logo href="/app" />
          <div className="order-last -mx-3 flex w-full items-center gap-1 overflow-x-auto sm:order-none sm:mx-0 sm:w-auto">
            <nav aria-label="Dashboard" className="flex items-center gap-1">
              <Suspense fallback={<NavLinks />}>
                <ActiveNav />
              </Suspense>
            </nav>
          </div>
          <SignOutButton />
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>
    </div>
  );
}
