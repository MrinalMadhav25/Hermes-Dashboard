"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { EmailHtmlFrame, hasRemoteContent } from "./email-html-frame";
import { PlainTextBody } from "./plain-text-body";
import { api, Button, ErrorBanner, Notice, PageHeader, PriorityBadge, Spinner, type TriageInfo } from "./ui";

type Message = {
  id: string;
  threadId: string;
  from: string;
  to: string;
  cc: string;
  replyTo: string;
  subject: string;
  date: string | null;
  unread: boolean;
  body: string;
  html: string | null; // sanitized server-side
  attachments: { filename: string; mimeType: string; size: number }[];
  triage: TriageInfo | null;
};

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function MessageView({ id }: { id: string }) {
  const router = useRouter();
  const [msg, setMsg] = useState<Message | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [view, setView] = useState<"html" | "text">("html");
  const [showImages, setShowImages] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<Message>(`/api/gmail/messages/${id}`)
      .then((m) => !cancelled && setMsg(m))
      .catch((e) => !cancelled && setError(e));
    return () => {
      cancelled = true;
    };
  }, [id]);

  async function act(action: "read" | "unread" | "archive") {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/gmail/messages/${id}/modify`, { method: "POST", body: { action } });
      if (action === "archive") {
        setNotice("Archived.");
        router.push("/");
      } else {
        setMsg((m) => m && { ...m, unread: action === "unread" });
      }
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title={msg?.subject ?? "Message"}>
        <Link href="/" className="rounded-md px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800">
          ← Inbox
        </Link>
        {msg && (
          <>
            <Button disabled={busy} onClick={() => act(msg.unread ? "read" : "unread")}>
              {msg.unread ? "Mark read" : "Mark unread"}
            </Button>
            <Button disabled={busy} onClick={() => act("archive")}>
              Archive
            </Button>
            <Link
              href={`/compose?replyTo=${msg.id}`}
              className="rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-zinc-100 ring-1 ring-inset ring-zinc-700 hover:bg-zinc-700"
            >
              ↩ Reply
            </Link>
            <Link
              href={`/compose?replyTo=${msg.id}&ai=1`}
              className="rounded-md bg-indigo-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-400"
            >
              ✨ Draft reply
            </Link>
          </>
        )}
      </PageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <div className="flex flex-col gap-3">
          <ErrorBanner error={error} onDismiss={() => setError(null)} />
          {notice && <Notice>{notice}</Notice>}
        </div>
        {!msg && !error && <Spinner />}
        {msg && (
          <article className="mx-auto max-w-4xl">
            <dl className="grid grid-cols-[4rem_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-zinc-500">From</dt>
              <dd className="text-zinc-100">{msg.from}</dd>
              <dt className="text-zinc-500">To</dt>
              <dd className="text-zinc-300">{msg.to}</dd>
              {msg.cc && (
                <>
                  <dt className="text-zinc-500">Cc</dt>
                  <dd className="text-zinc-300">{msg.cc}</dd>
                </>
              )}
              <dt className="text-zinc-500">Date</dt>
              <dd className="text-zinc-300">{msg.date ? new Date(msg.date).toLocaleString() : "—"}</dd>
            </dl>

            {msg.triage && (
              <div className="mt-4 flex flex-wrap items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm">
                <PriorityBadge priority={msg.triage.priority} />
                <span className="text-zinc-200">{msg.triage.summary}</span>
                <span className="text-zinc-500">→ {msg.triage.suggestedAction}</span>
              </div>
            )}

            {msg.attachments.length > 0 && (
              <div className="mt-4">
                <div className="mb-1 text-xs uppercase tracking-wide text-zinc-500">Attachments</div>
                <ul className="flex flex-wrap gap-2">
                  {msg.attachments.map((a, i) => (
                    <li key={i} className="rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-300">
                      📎 {a.filename} <span className="text-zinc-500">({formatSize(a.size)})</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-6">
              {msg.html && (
                <div className="mb-2 flex flex-wrap items-center justify-end gap-2 text-xs">
                  {view === "html" && !showImages && hasRemoteContent(msg.html) && (
                    <>
                      <span className="text-zinc-500">Remote images are blocked.</span>
                      <Button className="px-2 py-1 text-xs" onClick={() => setShowImages(true)}>
                        Show images
                      </Button>
                    </>
                  )}
                  <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setView(view === "html" ? "text" : "html")}>
                    {view === "html" ? "View plain text" : "View formatted"}
                  </Button>
                </div>
              )}
              {msg.html && view === "html" ? (
                <EmailHtmlFrame html={msg.html} showImages={showImages} />
              ) : (
                <PlainTextBody text={msg.body} />
              )}
            </div>
          </article>
        )}
      </div>
    </div>
  );
}
