import { Suspense } from "react";
import { Nav, NavLinks } from "@/components/nav";
import { signOutAction } from "../actions";

export default function DashboardLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex h-dvh">
      <aside className="flex w-60 shrink-0 flex-col border-r border-zinc-800 bg-zinc-900/50 px-3 py-4">
        <div className="mb-6 flex items-center gap-2 px-3">
          <span className="text-lg">🪽</span>
          <span className="whitespace-nowrap font-semibold tracking-tight text-white">Hermes Dashboard</span>
        </div>
        <Suspense fallback={<NavLinks pathname={null} />}>
          <Nav />
        </Suspense>
        <div className="mt-auto px-1">
          <form action={signOutAction}>
            <button className="w-full rounded-md px-3 py-2 text-left text-xs text-zinc-500 hover:bg-zinc-800/60 hover:text-zinc-200">
              Sign out
            </button>
          </form>
          <p className="px-3 text-[10px] text-zinc-600">Local only · localhost:3000</p>
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">{children}</main>
    </div>
  );
}
