"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, Button, displayName, ErrorBanner, formatDate, Notice, PageHeader, PriorityBadge, Spinner, type Priority } from "./ui";

type Row = {
  messageId: string;
  sender: string | null;
  subject: string | null;
  date: string | null;
  priority: Priority;
  summary: string;
  suggestedAction: string;
};
type Cached = { unreadCount: number; untriagedCount: number; results: Row[] };
type RunResult = { triagedNow: number; unreadCount: number; remaining: number; results: Row[] };

const GROUPS: { key: Priority; title: string }[] = [
  { key: "urgent", title: "Urgent" },
  { key: "reply_needed", title: "Reply needed" },
  { key: "fyi", title: "FYI" },
  { key: "junk", title: "Junk" },
];

export function TriageView() {
  const [data, setData] = useState<Cached | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Cached>("/api/triage").then(setData).catch(setError);
  }, []);

  useEffect(load, [load]);

  async function run() {
    setRunning(true);
    setError(null);
    setNotice(null);
    try {
      const r = await api<RunResult>("/api/triage", { method: "POST" });
      setData({ unreadCount: r.unreadCount, untriagedCount: r.remaining, results: r.results });
      setNotice(
        r.triagedNow > 0
          ? `Triaged ${r.triagedNow} new message${r.triagedNow === 1 ? "" : "s"} in one Gemini request.`
          : "Nothing new to triage — results come from the cache.",
      );
    } catch (e) {
      setError(e as Error);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Triage">
        {data && (
          <span className="text-xs text-zinc-500">
            {data.unreadCount} unread in last 3 days · {data.untriagedCount} untriaged
          </span>
        )}
        <Button variant="primary" onClick={run} disabled={running}>
          {running ? "Triaging…" : "⚡ Triage inbox"}
        </Button>
      </PageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <div className="flex flex-col gap-3">
          <ErrorBanner error={error} onDismiss={() => setError(null)} />
          {notice && <Notice>{notice}</Notice>}
        </div>
        {!data && !error && <Spinner />}
        {data && data.results.length === 0 && (
          <div className="py-10 text-center text-sm text-zinc-500">
            {data.unreadCount === 0 ? "No unread mail from the last 3 days. 🎉" : "No triage results yet. Click “Triage inbox”."}
          </div>
        )}
        {data &&
          GROUPS.map((g) => {
            const rows = data.results.filter((r) => r.priority === g.key);
            if (rows.length === 0) return null;
            return (
              <section key={g.key} className="mt-4">
                <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-zinc-300">
                  <PriorityBadge priority={g.key} /> {g.title} <span className="font-normal text-zinc-500">({rows.length})</span>
                </h2>
                <ul className="divide-y divide-zinc-800/80 rounded-md border border-zinc-800">
                  {rows.map((r) => (
                    <li key={r.messageId}>
                      <Link href={`/message/${r.messageId}`} className="block px-4 py-2.5 hover:bg-zinc-900">
                        <div className="flex items-baseline gap-3 text-sm">
                          <span className="w-44 shrink-0 truncate text-zinc-200">{displayName(r.sender ?? "")}</span>
                          <span className="min-w-0 flex-1 truncate text-zinc-100">{r.subject}</span>
                          <span className="shrink-0 text-xs text-zinc-500">{formatDate(r.date)}</span>
                        </div>
                        <div className="mt-0.5 text-xs text-zinc-400">
                          {r.summary} <span className="text-indigo-300">→ {r.suggestedAction}</span>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
      </div>
    </div>
  );
}
