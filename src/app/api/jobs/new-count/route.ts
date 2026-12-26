import { errorResponse, json, requireSession } from "@/lib/api";
import { countNewJobsSince, parseSince } from "@/lib/jobs";

// GET /api/jobs/new-count?since=ISO: jobs still marked "new" that were saved since then.
// The sidebar passes the browser's local midnight, so this is the "new today" badge.
export async function GET(req: Request) {
  const denied = await requireSession();
  if (denied) return denied;
  const since = parseSince(new URL(req.url).searchParams.get("since"));
  if (since === null || Number.isNaN(since)) return json({ error: "since must be an ISO date" }, 400);
  try {
    return json({ count: countNewJobsSince(since) });
  } catch (err) {
    return errorResponse(err);
  }
}
