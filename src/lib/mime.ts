/**
 * Minimal RFC 2822 / MIME builder for plain-text messages.
 * - Header values are stripped of CR/LF (no header injection).
 * - Non-ASCII header text is RFC 2047 encoded (UTF-8, base64 encoded-words).
 * - Body is UTF-8, base64 transfer-encoded, CRLF line endings, 76-char lines.
 */

export type OutgoingMessage = {
  from?: string;
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string | null;
  references?: string | null;
};

const CRLF = "\r\n";

function stripNewlines(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function isAscii(value: string): boolean {
  return /^[\x20-\x7e]*$/.test(value);
}

/** RFC 2047 encode a header value as one or more UTF-8 B encoded-words (each <= 75 chars). */
export function encodeHeaderText(value: string): string {
  const clean = stripNewlines(value);
  if (isAscii(clean)) return clean;
  const words: string[] = [];
  let chunk = "";
  for (const ch of clean) {
    // 39 bytes -> 52 base64 chars + 12 chars overhead = 64, so even "Subject: " + word stays < 78
    if (Buffer.byteLength(chunk + ch, "utf8") > 39) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, "utf8").toString("base64")}?=`).join(`${CRLF} `);
}

const ADDR_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

/**
 * Parses a comma-separated recipient list ("a@b.com, Name <c@d.com>").
 * Returns the encoded header value, or throws with a readable message.
 */
export function formatAddressList(input: string): string {
  const parts = stripNewlines(input)
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) throw new Error("At least one recipient is required.");

  return parts
    .map((part) => {
      const angle = part.match(/^(.*)<([^<>]+)>$/);
      if (angle) {
        const name = angle[1].trim().replace(/^"(.*)"$/, "$1");
        const addr = angle[2].trim();
        if (!ADDR_RE.test(addr)) throw new Error(`Invalid email address: ${addr}`);
        if (!name) return addr;
        const encodedName = isAscii(name) ? `"${name.replace(/["\\]/g, "\\$&")}"` : encodeHeaderText(name);
        return `${encodedName} <${addr}>`;
      }
      if (!ADDR_RE.test(part)) throw new Error(`Invalid email address: ${part}`);
      return part;
    })
    .join(", ");
}

/** Extracts bare addresses from a header value like `"Name" <a@b.com>, c@d.com`. */
export function extractAddresses(header: string): string[] {
  const found = header.match(/[^\s<>",;:]+@[^\s<>",;:]+/g) ?? [];
  return [...new Set(found.map((a) => a.toLowerCase()))];
}

function base64Lines(text: string): string {
  const b64 = Buffer.from(text, "utf8").toString("base64");
  return (b64.match(/.{1,76}/g) ?? [""]).join(CRLF);
}

export function buildRfc2822(msg: OutgoingMessage): string {
  const headers: string[] = [];
  if (msg.from) headers.push(`From: ${formatAddressList(msg.from)}`);
  headers.push(`To: ${formatAddressList(msg.to)}`);
  headers.push(`Subject: ${encodeHeaderText(msg.subject)}`);
  if (msg.inReplyTo) headers.push(`In-Reply-To: ${stripNewlines(msg.inReplyTo)}`);
  if (msg.references) headers.push(`References: ${stripNewlines(msg.references)}`);
  headers.push("MIME-Version: 1.0");
  headers.push('Content-Type: text/plain; charset="UTF-8"');
  headers.push("Content-Transfer-Encoding: base64");

  const body = msg.body.replace(/\r\n|\r|\n/g, CRLF);
  return headers.join(CRLF) + CRLF + CRLF + base64Lines(body) + CRLF;
}

/** Gmail API wants the raw message as base64url. */
export function toGmailRaw(rfc2822: string): string {
  return Buffer.from(rfc2822, "utf8").toString("base64url");
}

/** "Re: " prefix unless already present. */
export function replySubject(subject: string): string {
  const s = subject.trim();
  return /^re:/i.test(s) ? s : `Re: ${s}`;
}

/** Builds In-Reply-To / References for a reply to a message with the given headers. */
export function threadHeaders(original: { messageId?: string | null; references?: string | null }) {
  const messageId = original.messageId?.trim() || null;
  if (!messageId) return { inReplyTo: null, references: original.references?.trim() || null };
  const refs = [original.references?.trim(), messageId].filter(Boolean).join(" ");
  return { inReplyTo: messageId, references: refs };
}
