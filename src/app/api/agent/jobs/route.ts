import { clampInt, errorResponse, json, requireAgentKey } from "@/lib/api";
import { JobsPayload, listJobsSince, parseSince, upsertJobs } from "@/lib/jobs";

// GET /api/agent/jobs?since=ISO_DATE&limit=200  (header: x-agent-key)
// Saved jobs, newest first. `since` filters on when a job was first saved.
export async function GET(req: Request) {
  const denied = requireAgentKey(req);
  if (denied) return denied;
  const url = new URL(req.url);
  const since = parseSince(url.searchParams.get("since"));
  if (since !== null && Number.isNaN(since)) {
    return json({ error: "since must be an ISO date, e.g. 2026-12-07 or 2026-12-07T00:00:00Z" }, 400);
  }
  const limit = clampInt(url.searchParams.get("limit"), 200, 1, 1000);
  try {
    const jobs = listJobsSince(since, limit);
    return json({ since: since === null ? null : new Date(since).toISOString(), count: jobs.length, jobs });
  } catch (err) {
    return errorResponse(err);
  }
}

// POST /api/agent/jobs {jobs: [...]}  (header: x-agent-key)
// Upserts by id (sha1 of the normalized url, or of title|company). Never changes a job's status.
export async function POST(req: Request) {
  const denied = requireAgentKey(req);
  if (denied) return denied;
  const body = await readJson(req);
  if (body === undefined) return json({ error: "Body must be JSON: {\"jobs\": [...]}" }, 400);
  const parsed = JobsPayload.safeParse(body);
  if (!parsed.success) {
    return json(
      {
        error: "Invalid body",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      400,
    );
  }
  try {
    const result = upsertJobs(parsed.data.jobs);
    return json({ received: parsed.data.jobs.length, ...result }, 201);
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * The agent sends JSON from a temp file written by PowerShell, which may be
 * UTF-8 with a BOM or UTF-16 (Out-File in Windows PowerShell 5.1). Accept all three.
 */
async function readJson(req: Request): Promise<unknown> {
  const bytes = new Uint8Array(await req.arrayBuffer());
  let encoding = "utf-8";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
  try {
    return JSON.parse(new TextDecoder(encoding).decode(bytes)); // TextDecoder drops the BOM
  } catch {
    return undefined;
  }
}
