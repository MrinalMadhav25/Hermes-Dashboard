import "server-only";
import { z } from "zod";
import { getDb } from "./db";
import { JOB_SOURCES, type Job, type JobStatus } from "./job-types";
import { cleanJobUrl, jobId } from "./job-id";

/**
 * Job leads saved by the Hermes job-scout skill (POST /api/agent/jobs) and
 * reviewed on the /jobs page. The agent can add and update jobs, but only the
 * UI changes a job's status, so a status set by hand is never overwritten.
 */

export { cleanJobUrl, isJobId, jobId } from "./job-id";

// ---------------------------------------------------------------------------
// Validation (POST /api/agent/jobs)
// ---------------------------------------------------------------------------

/** Optional text: missing, null and "" all become `empty`. */
const optText = <T extends string | null>(max: number, empty: T) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v): string | T => (v ? v : empty));

export const JobInput = z.object({
  title: z.string().trim().min(1).max(300),
  company: z.string().trim().min(1).max(200),
  location: optText(200, ""),
  url: z
    .string()
    .trim()
    .max(4000)
    .nullish()
    .transform((v, ctx) => {
      if (!v) return null;
      const cleaned = cleanJobUrl(v);
      if (!cleaned) {
        ctx.addIssue({ code: "custom", message: "url must be an http(s) URL" });
        return z.NEVER;
      }
      return cleaned;
    }),
  source: z.enum(JOB_SOURCES),
  // ConvertTo-Json keeps numbers, but accept "85" too; fractions are rounded.
  score: z.coerce.number().min(0).max(100).transform(Math.round),
  reasons: optText(2000, ""),
  resume_variant: optText(40, ""),
  cover_letter: optText(6000, null),
  cv_notes: optText(4000, null),
  stipend: optText(60, null),
});
export type JobInputT = z.infer<typeof JobInput>;

export const JobsPayload = z.object({
  // A one-item list can arrive as a bare object from some JSON builders: accept both.
  jobs: z.preprocess((v) => (v && typeof v === "object" && !Array.isArray(v) ? [v] : v), z.array(JobInput).max(200)),
});

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

type JobRow = Omit<Job, "created_at"> & { created_at: number };
const toJob = (r: JobRow): Job => ({ ...r, created_at: new Date(r.created_at).toISOString() });

const SELECT = `SELECT id, title, company, location, url, source, score, reasons, resume_variant,
                       cover_letter, cv_notes, stipend, status, created_at FROM jobs`;

/**
 * Insert new jobs; refresh the agent's fields on known ones. A missing or empty optional field
 * keeps the saved value. Never touches status or created_at.
 */
export function upsertJobs(jobs: JobInputT[]): { inserted: number; updated: number; ids: string[] } {
  const db = getDb();
  const exists = db.prepare(`SELECT 1 FROM jobs WHERE id = ?`);
  const upsert = db.prepare(
    `INSERT INTO jobs (id, title, company, location, url, source, score, reasons, resume_variant,
                       cover_letter, cv_notes, stipend, status, created_at)
     VALUES (@id, @title, @company, @location, @url, @source, @score, @reasons, @resume_variant,
             @cover_letter, @cv_notes, @stipend, 'new', @now)
     ON CONFLICT(id) DO UPDATE SET
       title          = excluded.title,
       company        = excluded.company,
       location       = COALESCE(NULLIF(excluded.location, ''), jobs.location),
       url            = COALESCE(excluded.url, jobs.url),
       source         = excluded.source,
       score          = excluded.score,
       reasons        = COALESCE(NULLIF(excluded.reasons, ''), jobs.reasons),
       resume_variant = COALESCE(NULLIF(excluded.resume_variant, ''), jobs.resume_variant),
       cover_letter   = COALESCE(excluded.cover_letter, jobs.cover_letter),
       cv_notes       = COALESCE(excluded.cv_notes, jobs.cv_notes),
       stipend        = COALESCE(excluded.stipend, jobs.stipend)`,
  );
  const now = Date.now();
  let inserted = 0;
  let updated = 0;
  const ids: string[] = [];
  db.transaction(() => {
    for (const job of jobs) {
      const id = jobId(job);
      if (exists.get(id)) updated++;
      else inserted++;
      upsert.run({ ...job, id, now });
      ids.push(id);
    }
  })();
  return { inserted, updated, ids };
}

/** Newest first. `sinceMs` filters on when a job was first saved. */
export function listJobsSince(sinceMs: number | null, limit: number): Job[] {
  const rows = getDb()
    .prepare(`${SELECT} WHERE created_at >= ? ORDER BY created_at DESC, score DESC LIMIT ?`)
    .all(sinceMs ?? 0, limit) as JobRow[];
  return rows.map(toJob);
}

/** For the /jobs page: highest score first. */
export function listJobsByScore(limit: number): Job[] {
  const rows = getDb()
    .prepare(`${SELECT} ORDER BY score DESC, created_at DESC LIMIT ?`)
    .all(limit) as JobRow[];
  return rows.map(toJob);
}

/** Jobs still marked "new" that were saved at or after `sinceMs`. */
export function countNewJobsSince(sinceMs: number): number {
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS n FROM jobs WHERE status = 'new' AND created_at >= ?`)
    .get(sinceMs) as { n: number };
  return row.n;
}

/** UI only. Returns false if the job doesn't exist. */
export function setJobStatus(id: string, status: JobStatus): boolean {
  return getDb().prepare(`UPDATE jobs SET status = ? WHERE id = ?`).run(status, id).changes > 0;
}

/** Parses an ISO date/time query param to epoch ms; null when absent, NaN when invalid. */
export function parseSince(value: string | null): number | null {
  if (!value) return null;
  return Date.parse(value);
}

/** Which of these ids are already saved (any status). */
export function getSavedJobIds(ids: string[]): Set<string> {
  const out = new Set<string>();
  const db = getDb();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    if (chunk.length === 0) continue;
    const rows = db.prepare(`SELECT id FROM jobs WHERE id IN (${chunk.map(() => "?").join(",")})`).all(...chunk) as { id: string }[];
    for (const r of rows) out.add(r.id);
  }
  return out;
}
