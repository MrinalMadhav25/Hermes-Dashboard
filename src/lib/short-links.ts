import "server-only";
import { createHash } from "node:crypto";
import { getDb } from "./db";

/**
 * Some alert emails (e.g. Unstop via MoEngage) link every job through an opaque click tracker
 * whose URL is 1,000+ characters. Copying those through the model wastes tokens and invites
 * mistakes, so the candidates API swaps them for http://localhost:3000/go/<code>, which
 * redirects to the original link (signed-in only; see src/app/go/[code]/route.ts).
 */

export const SHORTEN_OVER_CHARS = 300;
const KEEP_DAYS = 90;

/** The dashboard's own origin (AUTH_URL), so links work from the /jobs page. */
function origin(): string {
  try {
    return new URL(process.env.AUTH_URL ?? "").origin;
  } catch {
    return "http://localhost:3000";
  }
}

export function isShortCode(code: unknown): code is string {
  return typeof code === "string" && /^[0-9a-f]{12}$/.test(code);
}

/** Returns each URL unchanged if short enough, else a /go/<code> link stored for it. */
export function shortenLongUrls(urls: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const long = [...new Set(urls)].filter((u) => u.length > SHORTEN_OVER_CHARS);
  for (const u of urls) out.set(u, u);
  if (long.length === 0) return out;

  const db = getDb();
  const insert = db.prepare(`INSERT OR IGNORE INTO short_links (code, url, created_at) VALUES (?, ?, ?)`);
  const now = Date.now();
  const base = origin();
  db.transaction(() => {
    for (const url of long) {
      const code = createHash("sha1").update(url).digest("hex").slice(0, 12);
      insert.run(code, url, now);
      out.set(url, `${base}/go/${code}`);
    }
    // Forget old links no saved job points to.
    db.prepare(
      `DELETE FROM short_links
        WHERE created_at < ?
          AND NOT EXISTS (SELECT 1 FROM jobs WHERE jobs.url LIKE '%/go/' || short_links.code)`,
    ).run(now - KEEP_DAYS * 86_400_000);
  })();
  return out;
}

export function resolveShortLink(code: string): string | null {
  const row = getDb().prepare(`SELECT url FROM short_links WHERE code = ?`).get(code) as { url: string } | undefined;
  return row?.url ?? null;
}
