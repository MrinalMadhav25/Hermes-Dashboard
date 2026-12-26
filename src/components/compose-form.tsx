"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, Button, displayName, ErrorBanner, Notice, PageHeader } from "./ui";

type DraftResponse = { to: string; subject: string; body: string; replyToMessageId: string; threadId: string };
type MessageResponse = { id: string; from: string; replyTo: string; subject: string };

const reSubject = (s: string) => (/^re:/i.test(s.trim()) ? s.trim() : `Re: ${s.trim()}`);

export function ComposeForm() {
  const params = useSearchParams();
  const replyTo = params.get("replyTo");
  const wantAi = params.get("ai") === "1";

  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [replyCtx, setReplyCtx] = useState<{ id: string; from: string; subject: string } | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  // Remember what we've loaded so returning to this (state-preserved) page never re-drafts over edits.
  const loadedKey = useRef<string | null>(null);

  async function aiDraft(messageId: string) {
    setDrafting(true);
    setError(null);
    try {
      const d = await api<DraftResponse>("/api/draft-reply", { method: "POST", body: { messageId } });
      setTo(d.to);
      setSubject(d.subject);
      setBody(d.body);
    } catch (e) {
      setError(e as Error);
    } finally {
      setDrafting(false);
    }
  }

  useEffect(() => {
    const key = `${replyTo ?? ""}|${wantAi}`;
    if (loadedKey.current === key) return;
    const previous = loadedKey.current;
    loadedKey.current = key;
    setSent(null);
    setError(null);

    if (!replyTo) {
      if (previous && !previous.startsWith("|")) {
        // Leaving reply mode: start a fresh message.
        setReplyCtx(null);
        setTo("");
        setSubject("");
        setBody("");
      }
      return;
    }

    api<MessageResponse>(`/api/gmail/messages/${replyTo}`)
      .then((m) => {
        setReplyCtx({ id: m.id, from: m.from, subject: m.subject });
        setTo(m.replyTo || m.from);
        setSubject(reSubject(m.subject));
        if (!wantAi) setBody("");
      })
      .catch((e) => setError(e));
    // Kicking off the AI draft is driven by the URL (?ai=1), guarded by loadedKey above.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (wantAi) aiDraft(replyTo);
  }, [replyTo, wantAi]);

  function requestSend(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!to.trim()) return setError(new Error("Add at least one recipient."));
    if (!subject.trim() && !confirm("Send without a subject?")) return;
    dialogRef.current?.showModal();
  }

  async function confirmSend() {
    dialogRef.current?.close();
    setSending(true);
    setError(null);
    try {
      await api("/api/gmail/send", {
        method: "POST",
        body: { to, subject, body, replyToMessageId: replyCtx?.id, confirmed: true },
      });
      setSent(`Sent to ${to}.`);
      setTo("");
      setSubject("");
      setBody("");
      setReplyCtx(null);
    } catch (e) {
      setError(e as Error);
    } finally {
      setSending(false);
    }
  }

  const inputCls =
    "w-full rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title={replyCtx ? "Reply" : "Compose"}>
        {replyCtx && (
          <Button
            type="button"
            disabled={drafting}
            onClick={() => (!body.trim() || confirm("Replace the current text with a new AI draft?")) && aiDraft(replyCtx.id)}
          >
            {drafting ? "Drafting…" : "✨ Draft with AI"}
          </Button>
        )}
      </PageHeader>

      <form onSubmit={requestSend} className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-3 overflow-y-auto px-6 py-4">
        <ErrorBanner error={error} onDismiss={() => setError(null)} />
        {sent && (
          <Notice>
            {sent} <Link href="/" className="underline">Back to inbox</Link>
          </Notice>
        )}
        {replyCtx && (
          <div className="flex items-center justify-between rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400">
            <span className="truncate">
              Replying to <span className="text-zinc-200">{displayName(replyCtx.from)}</span> · {replyCtx.subject}
            </span>
            <Link href={`/message/${replyCtx.id}`} className="shrink-0 underline">
              View original
            </Link>
          </div>
        )}
        {drafting && <div className="text-xs text-indigo-300">Gemini is writing a draft… nothing will be sent.</div>}

        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          To
          <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@example.com, Other <other@example.com>" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          Subject
          <input value={subject} onChange={(e) => setSubject(e.target.value)} className={inputCls} />
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-zinc-400">
          Body
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={16}
            className={`${inputCls} min-h-64 flex-1 resize-y font-sans leading-relaxed`}
          />
        </label>
        <div className="flex justify-end gap-2">
          <Button type="submit" variant="primary" disabled={sending || drafting}>
            {sending ? "Sending…" : "Send…"}
          </Button>
        </div>
      </form>

      <dialog
        ref={dialogRef}
        className="m-auto w-full max-w-md rounded-lg border border-zinc-700 bg-zinc-900 p-0 text-zinc-100 backdrop:bg-black/70"
      >
        <div className="flex flex-col gap-4 p-5">
          <h2 className="text-base font-semibold">Send this email?</h2>
          <dl className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-2 text-sm">
            <dt className="text-zinc-500">To</dt>
            <dd className="break-all font-medium">{to}</dd>
            <dt className="text-zinc-500">Subject</dt>
            <dd className="break-words font-medium">{subject || "(no subject)"}</dd>
            {replyCtx && (
              <>
                <dt className="text-zinc-500">Thread</dt>
                <dd className="text-zinc-300">Reply in existing thread</dd>
              </>
            )}
          </dl>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => dialogRef.current?.close()} autoFocus>
              Cancel
            </Button>
            <Button type="button" variant="primary" onClick={confirmSend}>
              Send now
            </Button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
