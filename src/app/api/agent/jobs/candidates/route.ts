import { clampInt, errorResponse, json, requireAgentKey } from "@/lib/api";
import { collectCandidates, DEFAULT_MAX_RESPONSE_CHARS } from "@/lib/job-candidates";

// GET /api/agent/jobs/candidates?days=1  (header: x-agent-key)
// One call gives job-scout everything to score: job-alert emails from the last `days` days
// (1-30, default 1) and filtered company-board jobs from job-watchlist.txt, minus jobs
// already saved. Feed and Gmail problems are reported in `warnings` instead of failing.
// `maxChars` (default 45000, under Hermes's 50,000-character terminal output limit) caps the
// response size: email bodies are shortened first, then the oldest emails are dropped.
export async function GET(req: Request) {
  const denied = requireAgentKey(req);
  if (denied) return denied;
  const params = new URL(req.url).searchParams;
  const days = clampInt(params.get("days"), 1, 1, 30);
  const maxChars = clampInt(params.get("maxChars"), DEFAULT_MAX_RESPONSE_CHARS, 10_000, 1_000_000);
  try {
    return json(await collectCandidates(days, maxChars));
  } catch (err) {
    return errorResponse(err);
  }
}
