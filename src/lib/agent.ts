import "server-only";
import { clampInt } from "./api";
import { listMessages, searchMessagesWithBody } from "./gmail";
import { extractLinks } from "./links";
import { AI_BODY_MAX_CHARS, cleanTextForAI, truncateText } from "./text";

/**
 * Shared implementation of the agent's read endpoints.
 * Query params:
 *   limit     1-50, default 20
 *   body      default true; "false" = no body (metadata only, faster)
 *   raw       "true" = original plain-text body instead of the cleaned one
 *   maxChars  cap for raw bodies, default 8000, max 50000 (cleaned bodies are capped at 2000)
 *   links     "true" = add links: [{text, url}] from the HTML part (tracking params stripped,
 *             duplicates removed, unsubscribe/footer/social links dropped)
 */
export async function agentMessages(q: string, url: URL) {
  const limit = clampInt(url.searchParams.get("limit"), 20, 1, 50);
  const includeBody = url.searchParams.get("body") !== "false";
  const raw = url.searchParams.get("raw") === "true";
  const includeLinks = url.searchParams.get("links") === "true";
  const maxChars = clampInt(url.searchParams.get("maxChars"), 8000, 100, 50_000);

  if (!includeBody && !includeLinks) {
    const page = await listMessages({ q, maxResults: limit });
    return { query: q, count: page.messages.length, messages: page.messages };
  }

  const messages = await searchMessagesWithBody(q, limit, { includeRawHtml: includeLinks });
  return {
    query: q,
    count: messages.length,
    ...(includeBody ? { bodyFormat: raw ? "raw" : "clean" } : {}),
    messages: messages.map((m) => {
      const out: Record<string, unknown> = {
        id: m.id,
        threadId: m.threadId,
        from: m.from,
        to: m.to,
        subject: m.subject,
        date: m.date,
        snippet: m.snippet,
        unread: m.unread,
        labelIds: m.labelIds,
      };
      if (includeBody) {
        const text = raw ? m.body : cleanTextForAI(m.body);
        const cap = raw ? maxChars : AI_BODY_MAX_CHARS;
        out.body = raw ? text.slice(0, cap) : truncateText(text, cap);
        out.bodyTruncated = text.length > cap;
      }
      if (includeLinks) out.links = extractLinks(m.rawHtml, m.body);
      out.attachments = m.attachments.map((a) => a.filename);
      return out;
    }),
  };
}
