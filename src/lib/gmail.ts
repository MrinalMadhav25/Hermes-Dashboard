import "server-only";
import type { gmail_v1 } from "googleapis";
import { convert as htmlToText } from "html-to-text";
import { getGmailClient } from "./google";
import { buildRfc2822, replySubject, threadHeaders, toGmailRaw } from "./mime";
import { sanitizeEmailHtml } from "./sanitize";

export type MessageSummary = {
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  date: string | null; // ISO
  snippet: string;
  unread: boolean;
  labelIds: string[];
};

export type Attachment = { filename: string; mimeType: string; size: number };

export type MessageDetail = MessageSummary & {
  cc: string;
  replyTo: string;
  messageIdHeader: string | null;
  references: string | null;
  body: string; // plain text only; HTML is converted to text
  /** Sanitized HTML part, for the sandboxed iframe view. Only set by getMessage(); null if none. */
  html: string | null;
  attachments: Attachment[];
};

const SUMMARY_HEADERS = ["From", "To", "Subject", "Date"];

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function header(headers: gmail_v1.Schema$MessagePartHeader[] | undefined, name: string): string {
  const h = headers?.find((x) => x.name?.toLowerCase() === name.toLowerCase());
  return h?.value ?? "";
}

function toIsoDate(msg: gmail_v1.Schema$Message): string | null {
  if (msg.internalDate) return new Date(Number(msg.internalDate)).toISOString();
  const d = header(msg.payload?.headers, "Date");
  const t = d ? Date.parse(d) : NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

function decodeEntities(s: string): string {
  // Gmail snippets are HTML-escaped.
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function toSummary(msg: gmail_v1.Schema$Message): MessageSummary {
  const headers = msg.payload?.headers;
  const labelIds = msg.labelIds ?? [];
  return {
    id: msg.id ?? "",
    threadId: msg.threadId ?? "",
    from: header(headers, "From"),
    to: header(headers, "To"),
    subject: header(headers, "Subject") || "(no subject)",
    date: toIsoDate(msg),
    snippet: decodeEntities(msg.snippet ?? ""),
    unread: labelIds.includes("UNREAD"),
    labelIds,
  };
}

function decodePartData(part: gmail_v1.Schema$MessagePart): string {
  const data = part.body?.data;
  if (!data) return "";
  const bytes = Buffer.from(data, "base64url");
  const ct = header(part.headers, "Content-Type");
  const charset = /charset="?([^";\s]+)"?/i.exec(ct)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function walkParts(part: gmail_v1.Schema$MessagePart | undefined, visit: (p: gmail_v1.Schema$MessagePart) => void) {
  if (!part) return;
  visit(part);
  for (const child of part.parts ?? []) walkParts(child, visit);
}

/** Inline (non-attachment) body parts of the given type, decoded. */
function bodyParts(payload: gmail_v1.Schema$MessagePart | undefined, mimeType: string): string[] {
  const out: string[] = [];
  walkParts(payload, (p) => {
    const isAttachment = Boolean(p.filename) || /attachment/i.test(header(p.headers, "Content-Disposition"));
    if (!isAttachment && p.mimeType === mimeType) out.push(decodePartData(p));
  });
  return out;
}

/** Plain text body. Prefers text/plain; otherwise converts HTML to text (tags, scripts, styles dropped). */
export function extractPlainText(payload: gmail_v1.Schema$MessagePart | undefined): string {
  const plain = bodyParts(payload, "text/plain");
  const html = bodyParts(payload, "text/html");
  const text = plain.join("\n").trim();
  if (text) return text;
  if (html.length) {
    return htmlToText(html.join("\n"), {
      wordwrap: false,
      selectors: [
        { selector: "img", format: "skip" },
        { selector: "style", format: "skip" },
        { selector: "script", format: "skip" },
        { selector: "a", options: { hideLinkHrefIfSameAsText: true } },
      ],
    }).trim();
  }
  return "";
}

/** Sanitized HTML body, or null when the message has no HTML part. */
function extractSanitizedHtml(payload: gmail_v1.Schema$MessagePart | undefined): string | null {
  const html = bodyParts(payload, "text/html");
  if (html.length === 0) return null;
  return sanitizeEmailHtml(html.join("\n")) || null;
}

function extractAttachments(payload: gmail_v1.Schema$MessagePart | undefined): Attachment[] {
  const out: Attachment[] = [];
  walkParts(payload, (p) => {
    if (p.filename) out.push({ filename: p.filename, mimeType: p.mimeType ?? "", size: p.body?.size ?? 0 });
  });
  return out;
}

/** Runs async work with a small concurrency limit (keeps Gmail quota happy). */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

// ---------------------------------------------------------------------------
// reads
// ---------------------------------------------------------------------------

export async function listMessages(opts: {
  q?: string;
  pageToken?: string;
  maxResults?: number;
}): Promise<{ messages: MessageSummary[]; nextPageToken: string | null; resultSizeEstimate: number }> {
  const { gmail } = await getGmailClient();
  const list = await gmail.users.messages.list({
    userId: "me",
    q: opts.q || undefined,
    pageToken: opts.pageToken || undefined,
    maxResults: opts.maxResults ?? 25,
  });
  const ids = (list.data.messages ?? []).map((m) => m.id!).filter(Boolean);
  const messages = await mapLimit(ids, 10, async (id) => {
    const res = await gmail.users.messages.get({
      userId: "me",
      id,
      format: "metadata",
      metadataHeaders: SUMMARY_HEADERS,
    });
    return toSummary(res.data);
  });
  return {
    messages,
    nextPageToken: list.data.nextPageToken ?? null,
    resultSizeEstimate: list.data.resultSizeEstimate ?? 0,
  };
}

export async function getMessage(id: string): Promise<MessageDetail> {
  const { gmail } = await getGmailClient();
  const res = await gmail.users.messages.get({ userId: "me", id, format: "full" });
  return toDetail(res.data, { withHtml: true });
}

function toDetail(msg: gmail_v1.Schema$Message, opts: { withHtml?: boolean } = {}): MessageDetail {
  const headers = msg.payload?.headers;
  return {
    ...toSummary(msg),
    cc: header(headers, "Cc"),
    replyTo: header(headers, "Reply-To"),
    messageIdHeader: header(headers, "Message-ID") || header(headers, "Message-Id") || null,
    references: header(headers, "References") || null,
    body: extractPlainText(msg.payload),
    html: opts.withHtml ? extractSanitizedHtml(msg.payload) : null,
    attachments: extractAttachments(msg.payload),
  };
}

/**
 * Full messages (with plain-text body) for a query; used by the agent API.
 * With includeRawHtml, also returns the unsanitized HTML part (server-side link extraction only).
 */
export async function searchMessagesWithBody(
  q: string,
  limit: number,
  opts: { includeRawHtml?: boolean } = {},
): Promise<(MessageDetail & { rawHtml: string | null })[]> {
  const { gmail } = await getGmailClient();
  const list = await gmail.users.messages.list({ userId: "me", q, maxResults: limit });
  const ids = (list.data.messages ?? []).map((m) => m.id!).filter(Boolean);
  return mapLimit(ids, 8, async (id) => {
    const res = await gmail.users.messages.get({ userId: "me", id, format: "full" });
    const rawHtml = opts.includeRawHtml ? bodyParts(res.data.payload, "text/html").join("\n") || null : null;
    return { ...toDetail(res.data), rawHtml };
  });
}

export async function listMessageIds(q: string, max: number): Promise<string[]> {
  const { gmail } = await getGmailClient();
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const res = await gmail.users.messages.list({
      userId: "me",
      q,
      maxResults: Math.min(500, max - ids.length),
      pageToken,
    });
    for (const m of res.data.messages ?? []) if (m.id) ids.push(m.id);
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken && ids.length < max);
  return ids;
}

export async function getMessagesByIds(ids: string[]): Promise<MessageDetail[]> {
  const { gmail } = await getGmailClient();
  return mapLimit(ids, 8, async (id) => {
    const res = await gmail.users.messages.get({ userId: "me", id, format: "full" });
    return toDetail(res.data);
  });
}

// ---------------------------------------------------------------------------
// writes (no delete anywhere, by design)
// ---------------------------------------------------------------------------

export type ModifyAction = "read" | "unread" | "archive";

export async function modifyMessage(id: string, action: ModifyAction) {
  const { gmail } = await getGmailClient();
  const body: gmail_v1.Schema$ModifyMessageRequest =
    action === "read"
      ? { removeLabelIds: ["UNREAD"] }
      : action === "unread"
        ? { addLabelIds: ["UNREAD"] }
        : { removeLabelIds: ["INBOX"] };
  const res = await gmail.users.messages.modify({ userId: "me", id, requestBody: body });
  return { id: res.data.id, labelIds: res.data.labelIds ?? [] };
}

type Compose = { to: string; subject: string; body: string };

/** Reply context from the message being replied to: thread id + threading headers. */
async function replyContextFromMessage(gmail: gmail_v1.Gmail, messageId: string) {
  const res = await gmail.users.messages.get({
    userId: "me",
    id: messageId,
    format: "metadata",
    metadataHeaders: ["Message-ID", "References", "Subject"],
  });
  const h = res.data.payload?.headers;
  return {
    threadId: res.data.threadId ?? undefined,
    subject: header(h, "Subject"),
    ...threadHeaders({
      messageId: header(h, "Message-ID") || header(h, "Message-Id"),
      references: header(h, "References"),
    }),
  };
}

/** Reply context from a thread: replies to its latest message. */
async function replyContextFromThread(gmail: gmail_v1.Gmail, threadId: string) {
  const res = await gmail.users.threads.get({
    userId: "me",
    id: threadId,
    format: "metadata",
    metadataHeaders: ["Message-ID", "References", "Subject"],
  });
  const last = res.data.messages?.at(-1);
  const h = last?.payload?.headers;
  return {
    threadId: res.data.id ?? threadId,
    subject: header(h, "Subject"),
    ...threadHeaders({
      messageId: header(h, "Message-ID") || header(h, "Message-Id"),
      references: header(h, "References"),
    }),
  };
}

/** Sends a message. Only the confirmed UI route calls this; the agent API never does. */
export async function sendMessage(input: Compose & { replyToMessageId?: string }) {
  const { gmail, email } = await getGmailClient();
  const ctx = input.replyToMessageId ? await replyContextFromMessage(gmail, input.replyToMessageId) : null;
  const raw = toGmailRaw(
    buildRfc2822({
      from: email,
      to: input.to,
      subject: input.subject,
      body: input.body,
      inReplyTo: ctx?.inReplyTo,
      references: ctx?.references,
    }),
  );
  const res = await gmail.users.messages.send({
    userId: "me",
    requestBody: { raw, threadId: ctx?.threadId },
  });
  return { id: res.data.id, threadId: res.data.threadId };
}

/** Creates a Gmail draft (never sends). Optionally threads it as a reply. */
export async function createDraft(input: Compose & { threadId?: string; replyToMessageId?: string }) {
  const { gmail, email } = await getGmailClient();
  const ctx = input.replyToMessageId
    ? await replyContextFromMessage(gmail, input.replyToMessageId)
    : input.threadId
      ? await replyContextFromThread(gmail, input.threadId)
      : null;
  const raw = toGmailRaw(
    buildRfc2822({
      from: email,
      to: input.to,
      subject: input.subject,
      body: input.body,
      inReplyTo: ctx?.inReplyTo,
      references: ctx?.references,
    }),
  );
  const res = await gmail.users.drafts.create({
    userId: "me",
    requestBody: { message: { raw, threadId: ctx?.threadId } },
  });
  return { id: res.data.id, messageId: res.data.message?.id, threadId: res.data.message?.threadId };
}

export async function getProfile() {
  const { gmail } = await getGmailClient();
  const res = await gmail.users.getProfile({ userId: "me" });
  return { email: res.data.emailAddress, messagesTotal: res.data.messagesTotal };
}

export { replySubject };
