"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const ITEMS = [
  { href: "/", label: "Inbox", icon: "📥" },
  { href: "/triage", label: "Triage", icon: "⚡" },
  { href: "/jobs", label: "Jobs", icon: "💼" },
  { href: "/compose", label: "Compose", icon: "✏️" },
  { href: "/settings", label: "Settings", icon: "⚙️" },
];

/** Fired by the /jobs page after a status change so the sidebar badge updates. */
export const JOBS_CHANGED_EVENT = "hermes:jobs-changed";

/** Static fallback (no active item) used while the pathname streams in. */
export function NavLinks({ pathname, newJobsToday = 0 }: { pathname: string | null; newJobsToday?: number }) {
  return (
    <nav className="flex flex-col gap-0.5">
      {ITEMS.map((item) => {
        const active =
          pathname === null
            ? false
            : item.href === "/"
              ? pathname === "/" || pathname.startsWith("/message/")
              : pathname.startsWith(item.href);
        const badge = item.href === "/jobs" && newJobsToday > 0 ? newJobsToday : null;
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors ${
              active ? "bg-zinc-800 font-medium text-white" : "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100"
            }`}
          >
            <span aria-hidden className="w-4 text-center">
              {item.icon}
            </span>
            {item.label}
            {badge !== null && (
              <span
                title={`${badge} new today`}
                className="ml-auto rounded-full bg-indigo-500/20 px-1.5 text-[11px] font-medium text-indigo-200 ring-1 ring-inset ring-indigo-500/40"
              >
                {badge} new
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

function localMidnightIso() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

export function Nav() {
  const pathname = usePathname();
  const [newJobsToday, setNewJobsToday] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      fetch(`/api/jobs/new-count?since=${encodeURIComponent(localMidnightIso())}`, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { count?: number } | null) => {
          if (!cancelled && typeof data?.count === "number") setNewJobsToday(data.count);
        })
        .catch(() => {}); // the badge is optional; never break the sidebar
    load();
    window.addEventListener(JOBS_CHANGED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(JOBS_CHANGED_EVENT, load);
    };
  }, [pathname]);

  return <NavLinks pathname={pathname} newJobsToday={newJobsToday} />;
}
