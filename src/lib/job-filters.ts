import { cleanJobUrl, jobId } from "./job-id";
import { truncateText } from "./text";

/**
 * Deterministic job-candidate logic for GET /api/agent/jobs/candidates: watchlist parsing,
 * feed normalization, title/location filters, link unwrapping, dedupe and capping.
 * Pure (no network, no DB) so it can be unit-tested; see job-filters.test.ts.
 */

export type BoardSource = "greenhouse" | "lever" | "ashby";

export type BoardJob = {
  title: string;
  company: string;
  location: string;
  url: string;
  source: BoardSource;
  stipend?: string;
  posted?: string; // YYYY-MM-DD
};

/** A normalized job plus the facts the location filter needs (not sent to the agent). */
export type RawBoardJob = BoardJob & { postedMs: number | null; locations: string[]; remote: boolean; countryIndia: boolean };

// ---------------------------------------------------------------------------
// Watchlist
// ---------------------------------------------------------------------------

export type Feed = { ats: BoardSource; slug: string };

/** Parses job-watchlist.txt: one `ats:slug` per line, # comments and blank lines ignored. */
export function parseWatchlist(text: string): { feeds: Feed[]; invalid: string[] } {
  const feeds: Feed[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^(greenhouse|lever|ashby)\s*:\s*([A-Za-z0-9][A-Za-z0-9._-]{0,99})$/i);
    if (!m) {
      invalid.push(line.slice(0, 80));
      continue;
    }
    const feed = { ats: m[1].toLowerCase() as BoardSource, slug: m[2] };
    const key = `${feed.ats}:${feed.slug.toLowerCase()}`;
    if (!seen.has(key)) feeds.push(feed);
    seen.add(key);
  }
  return { feeds, invalid };
}

export function feedUrl({ ats, slug }: Feed): string {
  const s = encodeURIComponent(slug);
  if (ats === "greenhouse") return `https://boards-api.greenhouse.io/v1/boards/${s}/jobs`;
  if (ats === "lever") return `https://api.lever.co/v0/postings/${s}?mode=json`;
  return `https://api.ashbyhq.com/posting-api/job-board/${s}?includeCompensation=true`;
}

// ---------------------------------------------------------------------------
// Feed normalization
// ---------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const MAX_STIPEND = 60;

function toMs(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : t;
}

function finish(job: Omit<RawBoardJob, "posted" | "url"> & { url: string }): RawBoardJob | null {
  const url = cleanJobUrl(job.url);
  if (!job.title || !url) return null;
  const out: RawBoardJob = { ...job, url };
  if (job.postedMs !== null) out.posted = new Date(job.postedMs).toISOString().slice(0, 10);
  if (out.stipend) out.stipend = out.stipend.slice(0, MAX_STIPEND);
  else delete out.stipend;
  return out;
}

const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];

function displayLocation(locations: string[], remote: boolean) {
  const joined = locations.join("; ");
  if (!remote) return joined;
  return /remote/i.test(joined) ? joined : joined ? `Remote (${joined})` : "Remote";
}

/** Greenhouse: {jobs: [{title, absolute_url, location: {name}, company_name, first_published, updated_at}]} */
export function normalizeGreenhouse(data: unknown, slug: string): RawBoardJob[] {
  const jobs = isObj(data) && Array.isArray(data.jobs) ? data.jobs : [];
  return jobs.flatMap((j): RawBoardJob[] => {
    if (!isObj(j)) return [];
    const loc = isObj(j.location) ? str(j.location.name) : "";
    const locations = uniq([loc]);
    const job = finish({
      title: str(j.title),
      company: str(j.company_name) || slug,
      location: displayLocation(locations, false),
      url: str(j.absolute_url),
      source: "greenhouse",
      postedMs: toMs(j.first_published) ?? toMs(j.updated_at),
      locations,
      remote: false,
      countryIndia: false,
    });
    return job ? [job] : [];
  });
}

function leverStipend(range: unknown): string | undefined {
  if (!isObj(range)) return undefined;
  const fmt = (n: unknown) => (typeof n === "number" ? n.toLocaleString("en-IN") : "");
  const min = fmt(range.min);
  const max = fmt(range.max);
  if (!min && !max) return undefined;
  const amount = min && max && min !== max ? `${min}–${max}` : min || max;
  const interval = str(range.interval)
    .replace(/^per-/, "")
    .replace(/-salary$/, "");
  return `${str(range.currency)} ${amount}${interval ? `/${interval}` : ""}`.trim();
}

/** Lever: [{text, hostedUrl, categories: {location, allLocations}, workplaceType, country, createdAt, salaryRange}] */
export function normalizeLever(data: unknown, slug: string): RawBoardJob[] {
  const jobs = Array.isArray(data) ? data : [];
  return jobs.flatMap((j): RawBoardJob[] => {
    if (!isObj(j)) return [];
    const cats = isObj(j.categories) ? j.categories : {};
    const all = Array.isArray(cats.allLocations) ? cats.allLocations.map(str) : [];
    const locations = uniq(all.length ? all : [str(cats.location)]);
    const remote = str(j.workplaceType).toLowerCase() === "remote";
    const job = finish({
      title: str(j.text),
      company: slug,
      location: displayLocation(locations, remote),
      url: str(j.hostedUrl),
      source: "lever",
      stipend: leverStipend(j.salaryRange),
      postedMs: toMs(j.createdAt),
      locations,
      remote,
      countryIndia: str(j.country).toUpperCase() === "IN",
    });
    return job ? [job] : [];
  });
}

/** Ashby: {jobs: [{title, jobUrl, location, secondaryLocations: [{location}], isRemote, address, publishedAt, compensation}]} */
export function normalizeAshby(data: unknown, slug: string): RawBoardJob[] {
  const jobs = isObj(data) && Array.isArray(data.jobs) ? data.jobs : [];
  return jobs.flatMap((j): RawBoardJob[] => {
    if (!isObj(j) || j.isListed === false) return [];
    const secondary = Array.isArray(j.secondaryLocations)
      ? j.secondaryLocations.map((s) => (isObj(s) ? str(s.location) : ""))
      : [];
    const locations = uniq([str(j.location), ...secondary]);
    const remote = j.isRemote === true || str(j.workplaceType).toLowerCase() === "remote";
    const address = isObj(j.address) && isObj(j.address.postalAddress) ? j.address.postalAddress : {};
    const comp = isObj(j.compensation) ? str(j.compensation.compensationTierSummary) : "";
    const job = finish({
      title: str(j.title),
      company: slug,
      location: displayLocation(locations, remote),
      url: str(j.jobUrl),
      source: "ashby",
      stipend: comp || undefined,
      postedMs: toMs(j.publishedAt),
      locations,
      remote,
      countryIndia: /^india$/i.test(str(address.addressCountry)),
    });
    return job ? [job] : [];
  });
}

export function normalizeFeed(feed: Feed, data: unknown): RawBoardJob[] {
  if (feed.ats === "greenhouse") return normalizeGreenhouse(data, feed.slug);
  if (feed.ats === "lever") return normalizeLever(data, feed.slug);
  return normalizeAshby(data, feed.slug);
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

/** intern(s/ship), co-op, trainee, apprentice(ship), student, summer as whole words ("Internal" doesn't count). */
const INTERN_RE = /\b(?:intern(?:s|ship|ships)?|co-?op|trainee(?:ship)?|apprentice(?:ship)?|students?|summer)\b/i;

export function isInternTitle(title: string): boolean {
  return INTERN_RE.test(title);
}

const INDIA_TERMS = [
  "india", "bengaluru", "bangalore", "hyderabad", "pune", "gurugram", "gurgaon", "noida", "mumbai",
  "navi mumbai", "delhi", "new delhi", "ncr", "chennai", "kolkata", "ahmedabad", "jaipur", "kochi",
  "cochin", "chandigarh", "indore", "coimbatore", "thiruvananthapuram", "trivandrum", "mysuru", "mysore",
  "nagpur", "bhubaneswar", "lucknow", "vadodara", "surat", "goa", "visakhapatnam", "mohali", "kharagpur",
  "karnataka", "maharashtra", "telangana", "tamil nadu", "haryana", "uttar pradesh", "west bengal",
  "gujarat", "kerala", "rajasthan", "andhra pradesh", "odisha", "madhya pradesh",
];
const words = (terms: string[]) => new RegExp(`\\b(?:${terms.map((t) => t.replace(/ /g, "\\s+")).join("|")})\\b`, "i");
const INDIA_RE = words(INDIA_TERMS);
const OPEN_REGION_RE = /\b(?:apac|asia(?:[\s-]*pacific)?|anywhere|worldwide|global(?:ly)?)\b/i;
const REMOTE_RE = /\b(?:remote|wfh|work\s+from\s+home)\b/i;
// What may sit next to "Remote" without restricting it: "Remote", "Fully remote", "Remote-first", "100% Remote".
const REMOTE_FILLER_RE = /\b(?:remote|wfh|work\s+from\s+home|fully|full|first|friendly)\b|100%|[()[\]\-–—,;:/|.]/gi;

/** One location string, e.g. "Bengaluru, India", "Remote - US", "Remote (APAC)". */
function locationOk(loc: string, remote: boolean): boolean {
  // No bare "IN" country code: it is also Indiana ("Indianapolis, IN").
  if (INDIA_RE.test(loc)) return true;
  if (OPEN_REGION_RE.test(loc)) return true;
  if (remote || REMOTE_RE.test(loc)) return loc.replace(REMOTE_FILLER_RE, " ").trim() === "";
  return false;
}

/**
 * Location rule from the job-scout skill: keep India (any city or state), plain "Remote",
 * Remote India/APAC/Asia and Anywhere/Worldwide; drop remote roles restricted to another
 * country or region ("Remote - US", "US only", "EMEA only") and on-site roles outside India.
 * A job with several locations is kept if any of them qualifies. No location at all is kept
 * (unknown), so scoring can decide.
 */
export function isLocationAllowed(job: Pick<RawBoardJob, "locations" | "remote" | "countryIndia">): boolean {
  if (job.countryIndia) return true;
  const parts = job.locations.flatMap((l) => l.split(/\s*(?:;|\|)\s*/)).filter(Boolean);
  if (parts.length === 0) return true;
  return parts.some((p) => locationOk(p, job.remote));
}

/** Email subjects that are never job alerts. */
const NON_JOB_SUBJECT_RE =
  /\b(?:blogs?|newsletter|quiz(?:zes)?|courses?|webinars?|workshops?|masterclass(?:es)?|live\s+(?:session|class)|certifications?|bootcamps?)\b/i;

export function isNonJobSubject(subject: string): boolean {
  return NON_JOB_SUBJECT_RE.test(subject);
}

// ---------------------------------------------------------------------------
// Links in alert emails
// ---------------------------------------------------------------------------

/** Query params that carry a click tracker's real destination, e.g. Naukri's ?redirect=. */
const DESTINATION_PARAMS = ["redirect", "redirect_url", "redirectUrl", "url", "target_url", "dest", "destination", "goto"];

/**
 * Unwraps redirect wrappers whose real target is in the query string, without a network request
 * (so nothing registers a click): Google Alerts (google.com/url?url=…), Outlook Safe Links, and
 * trackers that pass the destination as ?redirect= / ?url= / … (Naukri's dl. and tr. links).
 * Opaque trackers (e.g. MoEngage's encrypted ?q=) are left as they are.
 */
export function unwrapUrl(url: string, depth = 0): string {
  if (depth > 3) return url;
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    const names =
      /(^|\.)google\.[a-z.]+$/.test(host) && u.pathname === "/url" ? ["url", "q"] : DESTINATION_PARAMS;
    for (const name of names) {
      const inner = u.searchParams.get(name);
      if (inner && /^https?:\/\/[^/]/i.test(inner)) return unwrapUrl(inner, depth + 1);
    }
  } catch {
    // not a URL: leave it alone
  }
  return url;
}

// ---------------------------------------------------------------------------
// Dedupe and cap
// ---------------------------------------------------------------------------

/**
 * Drops jobs already saved (same id as POST /api/agent/jobs uses: normalized URL, else
 * title|company) and duplicates within the list. Keeps the first occurrence.
 */
export function dedupeJobs<T extends { url: string | null; title: string; company: string }>(
  jobs: T[],
  savedIds: ReadonlySet<string>,
): { kept: T[]; alreadySaved: number; duplicates: number } {
  const seen = new Set<string>();
  const kept: T[] = [];
  let alreadySaved = 0;
  let duplicates = 0;
  for (const job of jobs) {
    const id = jobId(job);
    if (savedIds.has(id)) alreadySaved++;
    else if (seen.has(id)) duplicates++;
    else {
      seen.add(id);
      kept.push(job);
    }
  }
  return { kept, alreadySaved, duplicates };
}

/** Newest first by postedMs (undated last), at most `max`. */
export function capNewest<T extends { postedMs: number | null }>(jobs: T[], max: number): T[] {
  return [...jobs].sort((a, b) => (b.postedMs ?? -Infinity) - (a.postedMs ?? -Infinity)).slice(0, max);
}

/** What the agent receives: drop the filter-only fields. */
export function toBoardJob(job: RawBoardJob): BoardJob {
  const out: BoardJob = { title: job.title, company: job.company, location: job.location, url: job.url, source: job.source };
  if (job.stipend) out.stipend = job.stipend;
  if (job.posted) out.posted = job.posted;
  return out;
}

// ---------------------------------------------------------------------------
// Response size
// ---------------------------------------------------------------------------

/**
 * Keeps the response under `maxChars` (Hermes passes at most 50,000 characters of terminal
 * output to the model and cuts the middle out of anything longer). First shortens every email
 * body evenly, down to `minBodyChars`; then drops emails from the end (the oldest).
 */
export function fitEmailsToBudget<E extends { body: string }>(
  emails: E[],
  fullBodies: string[],
  sizeOf: (emails: E[]) => number,
  maxChars: number,
  { startBodyChars = 3000, minBodyChars = 500 } = {},
): { emails: E[]; bodyChars: number; dropped: number } {
  let bodyChars = startBodyChars;
  let current = emails;
  while (sizeOf(current) > maxChars && bodyChars > minBodyChars) {
    bodyChars = Math.max(minBodyChars, Math.floor(bodyChars * 0.75));
    current = emails.map((e, i) => ({ ...e, body: truncateText(fullBodies[i] ?? e.body, bodyChars) }));
  }
  let dropped = 0;
  while (current.length > 0 && sizeOf(current) > maxChars) {
    current = current.slice(0, -1);
    dropped++;
  }
  return { emails: current, bodyChars, dropped };
}
