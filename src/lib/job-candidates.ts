import "server-only";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { searchMessagesWithBody } from "./gmail";
import { jobId } from "./job-id";
import {
  capNewest,
  dedupeJobs,
  feedUrl,
  fitEmailsToBudget,
  isInternTitle,
  isLocationAllowed,
  isNonJobSubject,
  normalizeFeed,
  parseWatchlist,
  toBoardJob,
  unwrapUrl,
  type BoardJob,
  type Feed,
  type RawBoardJob,
} from "./job-filters";
import { cleanJobUrl, getSavedJobIds } from "./jobs";
import { extractLinks, type EmailLink } from "./links";
import { shortenLongUrls } from "./short-links";
import { cleanTextForAI, truncateText } from "./text";

/**
 * Everything job-scout needs for one run, collected without the model:
 * job-alert emails from Gmail plus filtered company-board jobs, minus anything already saved.
 */

export const JOB_ALERT_SENDERS =
  "from:jobalerts-noreply@linkedin.com OR from:naukri.com OR from:unstop OR from:wellfound.com OR " +
  "from:instahyre.com OR from:cutshort.io OR from:internshala.com OR from:googlealerts-noreply@google.com";

const MAX_EMAILS = 50;
const EMAIL_BODY_CHARS = 3000;
const MAX_LINKS_PER_EMAIL = 30;
const MAX_BOARD_JOBS = 60;
const FEED_TIMEOUT_MS = 10_000;

export type CandidateEmail = { id: string; from: string; subject: string; date: string | null; body: string; links: EmailLink[] };

export type Candidates = {
  days: number;
  /** job-profile.md from the Hermes home folder, so scoring needs no second tool call. */
  profile: string | null;
  emails: CandidateEmail[];
  boardJobs: BoardJob[];
  warnings: string[];
  counts: Record<string, number>;
};

/** %LOCALAPPDATA%\hermes by default; override with HERMES_HOME. */
export function hermesHome(): string {
  if (process.env.HERMES_HOME) return process.env.HERMES_HOME;
  return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "hermes");
}

/** Default response budget: under Hermes's 50,000-character terminal output limit. */
export const DEFAULT_MAX_RESPONSE_CHARS = 45_000;

export async function collectCandidates(days: number, maxChars = DEFAULT_MAX_RESPONSE_CHARS): Promise<Candidates> {
  const warnings: string[] = [];
  const [profile, emailPart, boardPart] = await Promise.all([
    readProfile(warnings),
    collectEmails(days, warnings),
    collectBoardJobs(warnings),
  ]);
  const counts: Record<string, number> = { ...emailPart.counts, ...boardPart.counts };
  const build = (emails: CandidateEmail[]): Candidates => ({
    days,
    profile,
    emails,
    boardJobs: boardPart.jobs,
    warnings,
    counts,
  });

  // Warnings and counts are filled in below, so leave room for them in the size check.
  const sizeOf = (emails: CandidateEmail[]) => JSON.stringify(build(emails)).length + 400;
  const fit = fitEmailsToBudget(emailPart.emails, emailPart.fullBodies, sizeOf, maxChars, {
    startBodyChars: EMAIL_BODY_CHARS,
  });
  if (fit.bodyChars < EMAIL_BODY_CHARS) {
    warnings.push(`size: email bodies shortened to ${fit.bodyChars} characters to stay under ${maxChars} characters`);
  }
  if (fit.dropped > 0) warnings.push(`size: dropped the ${fit.dropped} oldest emails to stay under ${maxChars} characters`);
  counts.emails = fit.emails.length;
  counts.emailsDroppedForSize = fit.dropped;
  return build(fit.emails);
}

const MAX_PROFILE_CHARS = 12_000;

async function readProfile(warnings: string[]): Promise<string | null> {
  const file = path.join(hermesHome(), "job-profile.md");
  try {
    const text = (await fs.readFile(file, "utf8")).replace(/\r\n/g, "\n").trim();
    if (text.length > MAX_PROFILE_CHARS) warnings.push(`profile: job-profile.md cut to ${MAX_PROFILE_CHARS} characters`);
    return text.slice(0, MAX_PROFILE_CHARS);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    warnings.push(code === "ENOENT" ? `profile: ${file} not found` : `profile: could not read ${file} (${code ?? "error"})`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Alert emails
// ---------------------------------------------------------------------------

async function collectEmails(days: number, warnings: string[]) {
  const counts = { emailsFound: 0, emailsSkippedNonJob: 0, emails: 0, emailLinksShortened: 0, emailLinksAlreadySaved: 0 };
  let messages: Awaited<ReturnType<typeof searchMessagesWithBody>>;
  try {
    messages = await searchMessagesWithBody(`newer_than:${days}d (${JOB_ALERT_SENDERS})`, MAX_EMAILS, {
      includeRawHtml: true,
    });
  } catch (err) {
    warnings.push(`gmail: ${err instanceof Error ? err.message : "search failed"}`);
    return { emails: [], fullBodies: [], counts };
  }
  counts.emailsFound = messages.length;
  if (messages.length === MAX_EMAILS) warnings.push(`gmail: only the ${MAX_EMAILS} newest alert emails were read`);

  const kept = messages.filter((m) => !isNonJobSubject(m.subject));
  counts.emailsSkippedNonJob = messages.length - kept.length;

  // Links: unwrap redirect wrappers, strip tracking, swap opaque click trackers for short
  // /go/ links, then drop ones already saved as jobs.
  const cleaned = kept.map((m) =>
    extractLinks(m.rawHtml, m.body).flatMap((l) => {
      const url = cleanJobUrl(unwrapUrl(l.url));
      return url ? [{ text: l.text, url, original: l.url }] : [];
    }),
  );
  const short = shortenLongUrls(cleaned.flat().map((l) => l.url));
  counts.emailLinksShortened = [...short].filter(([long, s]) => long !== s).length;
  const perEmail = cleaned.map((links) =>
    links.map((l) => {
      const url = short.get(l.url) ?? l.url;
      const id = jobId({ url, title: "", company: "" });
      // Also match the link as it appeared in the email, so jobs saved before unwrapping or
      // shortening (with the long tracker URL) still count as saved.
      const originalId = jobId({ url: l.original, title: "", company: "" });
      return { text: l.text, url, id, ids: [id, originalId] };
    }),
  );
  const saved = getSavedJobIds([...new Set(perEmail.flat().flatMap((l) => l.ids))]);

  const fullBodies = kept.map((m) => cleanTextForAI(m.body || m.snippet));
  const emails = kept.map((m, i): CandidateEmail => {
    const seen = new Set<string>();
    const links: EmailLink[] = [];
    for (const l of perEmail[i]) {
      if (l.ids.some((id) => saved.has(id))) {
        counts.emailLinksAlreadySaved++;
        continue;
      }
      if (seen.has(l.id) || links.length >= MAX_LINKS_PER_EMAIL) continue;
      seen.add(l.id);
      links.push({ text: l.text, url: l.url });
    }
    return {
      id: m.id,
      from: m.from,
      subject: m.subject,
      date: m.date,
      body: truncateText(fullBodies[i], EMAIL_BODY_CHARS),
      links,
    };
  });
  counts.emails = emails.length;
  return { emails, fullBodies, counts };
}

// ---------------------------------------------------------------------------
// Company boards
// ---------------------------------------------------------------------------

async function readWatchlist(warnings: string[]): Promise<Feed[]> {
  const file = path.join(hermesHome(), "job-watchlist.txt");
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    warnings.push(code === "ENOENT" ? `watchlist: ${file} not found` : `watchlist: could not read ${file} (${code ?? "error"})`);
    return [];
  }
  const { feeds, invalid } = parseWatchlist(text);
  for (const line of invalid) warnings.push(`watchlist: ignored line "${line}"`);
  return feeds;
}

async function fetchFeed(feed: Feed): Promise<unknown> {
  const res = await fetch(feedUrl(feed), {
    signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
    headers: { Accept: "application/json", "User-Agent": "hermes-dashboard (personal job alerts)" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function collectBoardJobs(warnings: string[]) {
  const feeds = await readWatchlist(warnings);
  const results = await Promise.allSettled(feeds.map(fetchFeed));

  const all: RawBoardJob[] = [];
  let feedsFailed = 0;
  results.forEach((r, i) => {
    const name = `${feeds[i].ats}:${feeds[i].slug}`;
    if (r.status === "rejected") {
      feedsFailed++;
      const e = r.reason as Error;
      warnings.push(`${name}: ${e?.name === "TimeoutError" ? `timed out after ${FEED_TIMEOUT_MS / 1000}s` : (e?.message ?? "failed")}`);
      return;
    }
    all.push(...normalizeFeed(feeds[i], r.value));
  });

  const interns = all.filter((j) => isInternTitle(j.title));
  const located = interns.filter(isLocationAllowed);
  const saved = getSavedJobIds(located.map((j) => jobId(j)));
  const { kept, alreadySaved, duplicates } = dedupeJobs(located, saved);
  const capped = capNewest(kept, MAX_BOARD_JOBS);

  return {
    jobs: capped.map(toBoardJob),
    counts: {
      feeds: feeds.length,
      feedsFailed,
      boardJobsFetched: all.length,
      boardAfterTitleFilter: interns.length,
      boardAfterLocationFilter: located.length,
      boardAlreadySaved: alreadySaved,
      boardDuplicates: duplicates,
      boardDroppedByCap: kept.length - capped.length,
      boardJobs: capped.length,
    },
  };
}
