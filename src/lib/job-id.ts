import { createHash } from "node:crypto";
import { cleanUrl } from "./links";

// Job ids and URL cleaning. Pure (no DB), so the dedupe logic can be unit-tested.

/** The URL as stored: http(s) only, tracking params and #fragment removed. */
export function cleanJobUrl(raw: string): string | null {
  const cleaned = cleanUrl(raw);
  if (!cleaned) return null;
  const u = new URL(cleaned);
  u.hash = "";
  return u.toString();
}

/**
 * Canonical form used only for the id, so the same posting reached through
 * slightly different links gets one row: scheme, "www.", trailing slash and
 * param order are ignored, and LinkedIn's email-only "/comm/" prefix is dropped.
 */
function normalizeForId(url: string): string {
  const u = new URL(url);
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  let path = u.pathname.replace(/\/+$/, "") || "/";
  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) path = path.replace(/^\/comm\//, "/");
  const params = [...u.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : "";
  return `${host}${path}${query}`;
}

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export function jobId(job: { url: string | null; title: string; company: string }): string {
  // Clean first (idempotent), so a raw link with tracking params matches its saved, cleaned form.
  const url = job.url ? cleanJobUrl(job.url) : null;
  const key = url ? normalizeForId(url) : `${squash(job.title)}|${squash(job.company)}`;
  return createHash("sha1").update(key).digest("hex");
}

export function isJobId(id: unknown): id is string {
  return typeof id === "string" && /^[0-9a-f]{40}$/.test(id);
}
