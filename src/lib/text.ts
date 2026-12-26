/**
 * Pure text helpers shared by the server (AI cleaning) and the client (linkified plain text).
 * No imports, so this file is safe in both bundles.
 */

/** Bare URLs: http(s)://… or www.… (stops at whitespace, quotes, brackets and parens). */
export const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'()[\]{}]+/gi;

/** Strips trailing punctuation that is almost always sentence punctuation, not part of the URL. */
export function trimUrl(url: string): string {
  return url.replace(/[.,;:!?*]+$/, "");
}

/** "https://www.naukri.com/job/123" -> "naukri.com". Returns null for anything that isn't http(s). */
export function domainOf(url: string): string | null {
  try {
    const u = new URL(/^www\./i.test(url) ? `https://${url}` : url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.hostname.replace(/^www\./i, "").toLowerCase() || null;
  } catch {
    return null;
  }
}

/** Absolute http(s) href for a detected URL, or null if it isn't one. */
export function hrefOf(url: string): string | null {
  const href = /^www\./i.test(url) ? `https://${url}` : url;
  return domainOf(href) ? href : null;
}

/** Normalizes line endings, trims trailing spaces and collapses runs of blank lines to one. */
export function collapseBlankLines(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\u00a0]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------------------------------------------------------------------------
// AI cleaning
// ---------------------------------------------------------------------------

export const AI_BODY_MAX_CHARS = 2000;

// Zero-width / invisible characters used as preheader padding in marketing mail.
const INVISIBLE_RE =
  /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u206a-\u206f\u3164\ufeff\uffa0]/g;

// Footer / tracking boilerplate. Matching lines (under 300 chars) are dropped.
const BOILERPLATE_RES = [
  /unsubscribe/i,
  /\bopt[\s-]?out\b/i,
  /manage (your )?(email |notification |subscription |communication )?(preferences|settings|subscriptions)/i,
  /update (your )?(email |notification )?preferences/i,
  /\bview (this |the )?(email|message|newsletter)? ?(in (a |your )?browser|online|as a web ?page)/i,
  /you('re| are) receiving (this|these)/i,
  /(this|the) (e-?mail|message) was sent to/i,
  /if you no longer wish to receive/i,
  /\bwas sent (to you )?because you/i,
  /add (us|.+) to your (address book|contacts|safe senders)/i,
  /all rights reserved/i,
  /^\s*(©|copyright\b|\(c\)\s*\d{4})/i,
  /^\s*(privacy policy|terms (of (service|use)|and conditions)|help center|contact us)(\s*[|·•-]\s*.*)?$/i,
];

const SEPARATOR_LINE_RE = /^[\s\-_=*~#|•·.+]+$/;
// Long unbroken runs of base64 / hex / url-encoded junk (tracking ids, encoded params).
const ENCODED_RE = /[A-Za-z0-9+/=_%.-]{40,}/g;

function replaceUrlsWithDomains(text: string): string {
  const token = (url: string) => {
    const d = domainOf(trimUrl(url));
    return d ? `[link:${d}]` : "";
  };
  return (
    text
      // html-to-text writes links as "Text [https://…]"; also "<https://…>"
      .replace(/\[\s*((?:https?:\/\/|www\.)[^\s\]]+)\s*\]/gi, (_, u: string) => token(u))
      .replace(/<((?:https?:\/\/|www\.)[^\s>]+)>/gi, (_, u: string) => token(u))
      .replace(/\[\s*mailto:[^\]]*\]/gi, "")
      .replace(URL_RE, (u) => {
        const trailing = u.slice(trimUrl(u).length);
        return token(u) + trailing;
      })
      // "[link:a.com] [link:a.com]" -> "[link:a.com]"
      .replace(/(\[link:[^\]]+\])(?:\s*\1)+/g, "$1")
  );
}

/** Cleans a body without truncating it (exported for callers that need to know if truncation happened). */
export function cleanTextForAI(text: string): string {
  const withoutUrls = replaceUrlsWithDomains(
    text.replace(/\r\n?/g, "\n").replace(INVISIBLE_RE, "").replace(/\u00a0/g, " "),
  );
  return withoutUrls
    .split("\n")
    .map((line) => line.replace(ENCODED_RE, "").replace(/[ \t\f\v]+/g, " ").trim())
    .filter((line) => {
      if (!line || SEPARATOR_LINE_RE.test(line)) return false;
      if (line.length < 300 && BOILERPLATE_RES.some((re) => re.test(line))) return false;
      return true;
    })
    .join("\n");
}

/** Truncates at a word boundary when possible; the result is at most `max` chars including "…". */
export function truncateText(text: string, max: number): string {
  if (text.length <= max) return text;
  let cut = text.slice(0, max - 1);
  const lastSpace = cut.search(/\s\S*$/);
  if (lastSpace > max - 100) cut = cut.slice(0, lastSpace);
  return `${cut.trimEnd()}…`;
}

/**
 * Prepares an email body for an LLM: every URL becomes [link:domain], footer/tracking
 * boilerplate and long encoded strings are removed, whitespace is collapsed, and the
 * result is truncated (default 2,000 chars).
 */
export function cleanBodyForAI(text: string, maxChars = AI_BODY_MAX_CHARS): string {
  return truncateText(cleanTextForAI(text), maxChars);
}
