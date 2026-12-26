import "server-only";
import { getTriageFor, saveTriage, type TriageRow } from "./db";
import { geminiModel, triageBatch } from "./gemini";
import { getMessagesByIds, listMessageIds } from "./gmail";
import { cleanBodyForAI } from "./text";

/** Unread inbox mail; used by the agent's /unread endpoint. */
export const UNREAD_QUERY = "is:unread in:inbox";
/** What "Triage inbox" looks at: recent unread mail only, so an old backlog is never sent to Gemini. */
export const TRIAGE_QUERY = "is:unread newer_than:3d";
/** Max messages sent to Gemini per run (one batched request). */
export const MAX_TRIAGE_BATCH = 50;
const EXCERPT_CHARS = 500;

/**
 * Triage unread mail from the last 3 days that hasn't been triaged yet (max 50), in ONE Gemini request.
 * Results are cached by message id, so a message is never triaged twice.
 */
export async function runTriage() {
  const unreadIds = await listMessageIds(TRIAGE_QUERY, 500);
  const cached = getTriageFor(unreadIds);
  const pending = unreadIds.filter((id) => !cached.has(id));
  const batchIds = pending.slice(0, MAX_TRIAGE_BATCH);

  let triagedNow = 0;
  if (batchIds.length > 0) {
    const messages = await getMessagesByIds(batchIds);
    const items = messages.map((m) => ({
      id: m.id,
      from: m.from,
      subject: m.subject,
      // Cleaned (links -> [link:domain], boilerplate removed), then the first 500 chars.
      excerpt: cleanBodyForAI(m.body || m.snippet, EXCERPT_CHARS),
    }));
    const results = await triageBatch(items);
    const byId = new Map(messages.map((m) => [m.id, m]));
    const model = geminiModel();
    saveTriage(
      results.map((r) => {
        const m = byId.get(r.id)!;
        return {
          messageId: r.id,
          threadId: m.threadId,
          sender: m.from,
          subject: m.subject,
          date: m.date,
          priority: r.priority,
          summary: r.summary,
          suggestedAction: r.suggested_action,
          model,
        };
      }),
    );
    triagedNow = results.length;
  }

  const after = getTriageFor(unreadIds);
  return {
    triagedNow,
    unreadCount: unreadIds.length,
    remaining: unreadIds.length - after.size,
    results: sortTriage(unreadIds.map((id) => after.get(id)).filter((r): r is TriageRow => Boolean(r))),
  };
}

/** Cached triage for unread mail from the last 3 days (one Gmail list call, no Gemini call). */
export async function getCachedTriageForUnread(max = 500) {
  const unreadIds = await listMessageIds(TRIAGE_QUERY, max);
  const cached = getTriageFor(unreadIds);
  return {
    unreadCount: unreadIds.length,
    untriagedCount: unreadIds.length - cached.size,
    results: sortTriage(unreadIds.map((id) => cached.get(id)).filter((r): r is TriageRow => Boolean(r))),
  };
}

const ORDER = { urgent: 0, reply_needed: 1, fyi: 2, junk: 3 } as const;

function sortTriage(rows: TriageRow[]) {
  return rows.sort((a, b) => ORDER[a.priority] - ORDER[b.priority]);
}
