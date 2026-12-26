"use client";

import Link from "next/link";
import type { ReactNode } from "react";

export type Priority = "urgent" | "reply_needed" | "fyi" | "junk";
export type TriageInfo = { priority: Priority; summary: string; suggestedAction: string };

export class ApiClientError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
  }
}

/** fetch() wrapper for our own JSON routes. Throws ApiClientError with the server's message. */
export async function api<T>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(url, {
    method: init?.method ?? "GET",
    headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      res.status === 429
        ? (data.error ?? "Gemini rate limit hit. Wait a minute and try again.")
        : (data.error ?? `Request failed (${res.status})`);
    throw new ApiClientError(msg, res.status, data.code);
  }
  return data as T;
}

const BADGE: Record<Priority, { label: string; cls: string }> = {
  urgent: { label: "Urgent", cls: "bg-red-500/15 text-red-300 ring-red-500/30" },
  reply_needed: { label: "Reply needed", cls: "bg-amber-500/15 text-amber-300 ring-amber-500/30" },
  fyi: { label: "FYI", cls: "bg-sky-500/15 text-sky-300 ring-sky-500/30" },
  junk: { label: "Junk", cls: "bg-zinc-500/15 text-zinc-400 ring-zinc-500/30" },
};

export function PriorityBadge({ priority }: { priority: Priority }) {
  const b = BADGE[priority];
  return (
    <span className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${b.cls}`}>
      {b.label}
    </span>
  );
}

export function ErrorBanner({ error, onDismiss }: { error: ApiClientError | Error | null; onDismiss?: () => void }) {
  if (!error) return null;
  const status = error instanceof ApiClientError ? error.status : 0;
  const authProblem = status === 401;
  const rateLimited = status === 429;
  return (
    <div
      role="alert"
      className={`flex items-start justify-between gap-3 rounded-md border px-3 py-2 text-sm ${
        rateLimited ? "border-amber-500/40 bg-amber-500/10 text-amber-200" : "border-red-500/40 bg-red-500/10 text-red-200"
      }`}
    >
      <span>
        {rateLimited && <strong className="mr-1">Rate limited.</strong>}
        {error.message}
        {authProblem && (
          <>
            {" "}
            <Link href="/signin" className="underline">
              Sign in again
            </Link>
          </>
        )}
      </span>
      {onDismiss && (
        <button onClick={onDismiss} className="text-xs opacity-70 hover:opacity-100" aria-label="Dismiss">
          ✕
        </button>
      )}
    </div>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">
      {children}
    </div>
  );
}

export function Button({
  children,
  variant = "secondary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" }) {
  const styles = {
    primary: "bg-indigo-500 text-white hover:bg-indigo-400 disabled:bg-indigo-500/40",
    secondary: "bg-zinc-800 text-zinc-100 hover:bg-zinc-700 ring-1 ring-inset ring-zinc-700 disabled:opacity-50",
    ghost: "text-zinc-300 hover:bg-zinc-800 hover:text-white disabled:opacity-50",
  }[variant];
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed ${styles} ${className}`}
    >
      {children}
    </button>
  );
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-6 py-4">
      <h1 className="text-lg font-semibold text-zinc-100">{title}</h1>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/** "Jane Doe <jane@x.com>" -> "Jane Doe" */
export function displayName(from: string): string {
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/);
  if (m) return m[1].trim() || m[2];
  return from;
}

export function formatDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function Spinner({ label = "Loading…" }: { label?: string }) {
  return <div className="px-6 py-10 text-center text-sm text-zinc-500">{label}</div>;
}
