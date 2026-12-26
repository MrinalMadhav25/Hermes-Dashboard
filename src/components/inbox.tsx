"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  api,
  ApiClientError,
  Button,
  displayName,
  ErrorBanner,
  formatDate,
  Notice,
  PageHeader,
  PriorityBadge,
  Spinner,
  type TriageInfo,
} from "./ui";

export type InboxMessage = {
  id: string;
  threadId: string;
  from: string;
  subject: string;
  date: string | null;
  snippet: string;
  unread: boolean;
  triage: TriageInfo | null;
};

type Page = { messages: InboxMessage[]; nextPageToken: string | null; resultSizeEstimate: number };
type TriageResult = { triagedNow: number; unreadCount: number };

export function Inbox() {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  // tokens[i] is the pageToken used to load page i (page 0 has none)
  const [tokens, setTokens] = useState<(string | undefined)[]>([undefined]);
  const [pageIndex, setPageIndex] = useState(0);
  const [page, setPage] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [triaging, setTriaging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async (q: string, token: string | undefined) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (q) params.set("q", q);
      if (token) params.set("pageToken", token);
      setPage(await api<Page>(`/api/gmail/messages?${params}`));
    } catch (e) {
      setError(e as Error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount / page change
    load(query, tokens[pageIndex]);
  }, [load, query, tokens, pageIndex]);

  function search(e: React.FormEvent) {
    e.preventDefault();
    setTokens([undefined]);
    setPageIndex(0);
    setQuery(input.trim());
  }

  function nextPage() {
    if (!page?.nextPageToken) return;
    setTokens((t) => [...t.slice(0, pageIndex + 1), page.nextPageToken!]);
    setPageIndex((i) => i + 1);
  }

  async function triage() {
    setTriaging(true);
    setError(null);
    setNotice(null);
    try {
      const r = await api<TriageResult>("/api/triage", { method: "POST" });
      setNotice(
        r.triagedNow > 0
          ? `Triaged ${r.triagedNow} new message${r.triagedNow === 1 ? "" : "s"}.`
          : r.unreadCount === 0
            ? "No unread mail from the last 3 days."
            : "Recent unread mail was already triaged (cached).",
      );
      await load(query, tokens[pageIndex]);
    } catch (e) {
      setError(e as Error);
    } finally {
      setTriaging(false);
    }
  }

  async function act(id: string, action: "read" | "unread" | "archive") {
    setError(null);
    try {
      await api(`/api/gmail/messages/${id}/modify`, { method: "POST", body: { action } });
      setPage((p) =>
        p && {
          ...p,
          messages:
            action === "archive" && !query
              ? p.messages.filter((m) => m.id !== id)
              : p.messages.map((m) => (m.id === id ? { ...m, unread: action === "unread" ? true : action === "read" ? false : m.unread } : m)),
        },
      );
    } catch (e) {
      setError(e as ApiClientError);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title={query ? `Search: ${query}` : "Inbox"}>
        <Button onClick={() => load(query, tokens[pageIndex])} disabled={loading} variant="ghost" title="Refresh">
          ↻ Refresh
        </Button>
        <Button onClick={triage} disabled={triaging} variant="primary">
          {triaging ? "Triaging…" : "⚡ Triage inbox"}
        </Button>
      </PageHeader>

      <div className="flex flex-col gap-3 px-6 py-3">
        <form onSubmit={search} className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder='Search with Gmail syntax, e.g. from:linkedin.com newer_than:7d is:unread'
            className="flex-1 rounded-md border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
          />
          <Button type="submit">Search</Button>
          {query && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setInput("");
                setTokens([undefined]);
                setPageIndex(0);
                setQuery("");
              }}
            >
              Clear
            </Button>
          )}
        </form>
        <ErrorBanner error={error} onDismiss={() => setError(null)} />
        {notice && <Notice>{notice}</Notice>}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading && !page ? (
          <Spinner />
        ) : page && page.messages.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-zinc-500">No messages.</div>
        ) : (
          <ul className={`divide-y divide-zinc-800/80 ${loading ? "opacity-60" : ""}`}>
            {page?.messages.map((m) => (
              <li key={m.id} className="group relative flex items-start gap-3 px-6 py-2.5 hover:bg-zinc-900">
                <span
                  className={`mt-2 h-2 w-2 shrink-0 rounded-full ${m.unread ? "bg-indigo-400" : "bg-transparent"}`}
                  aria-label={m.unread ? "unread" : undefined}
                />
                <Link href={`/message/${m.id}`} className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-3">
                    <span className={`w-48 shrink-0 truncate text-sm ${m.unread ? "font-semibold text-white" : "text-zinc-300"}`}>
                      {displayName(m.from)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm">
                      <span className={m.unread ? "font-semibold text-white" : "text-zinc-200"}>{m.subject}</span>
                      <span className="text-zinc-500"> — {m.snippet}</span>
                    </span>
                    <span className="shrink-0 text-xs text-zinc-500">{formatDate(m.date)}</span>
                  </div>
                  {m.triage && (
                    <div className="mt-1 flex items-center gap-2 pl-[204px] text-xs text-zinc-400">
                      <PriorityBadge priority={m.triage.priority} />
                      <span className="truncate">{m.triage.summary}</span>
                    </div>
                  )}
                </Link>
                <div className="absolute right-4 top-1.5 hidden gap-1 rounded-md bg-zinc-900 p-0.5 group-hover:flex">
                  <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => act(m.id, m.unread ? "read" : "unread")}>
                    {m.unread ? "Mark read" : "Mark unread"}
                  </Button>
                  <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => act(m.id, "archive")}>
                    Archive
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex items-center justify-between border-t border-zinc-800 px-6 py-2 text-xs text-zinc-500">
        <span>
          Page {pageIndex + 1}
          {page ? ` · ~${page.resultSizeEstimate} results` : ""}
        </span>
        <div className="flex gap-2">
          <Button variant="ghost" className="text-xs" disabled={pageIndex === 0 || loading} onClick={() => setPageIndex((i) => i - 1)}>
            ← Newer
          </Button>
          <Button variant="ghost" className="text-xs" disabled={!page?.nextPageToken || loading} onClick={nextPage}>
            Older →
          </Button>
        </div>
      </div>
    </div>
  );
}
