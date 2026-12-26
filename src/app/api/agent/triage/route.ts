import { errorResponse, json, requireAgentKey } from "@/lib/api";
import { getCachedTriageForUnread } from "@/lib/triage";

// GET /api/agent/triage: cached triage results for unread mail from the last 3 days.
// Never calls Gemini; run "Triage inbox" in the UI to fill the cache.
export async function GET(req: Request) {
  const denied = requireAgentKey(req);
  if (denied) return denied;
  try {
    return json(await getCachedTriageForUnread());
  } catch (err) {
    return errorResponse(err);
  }
}
