import { errorResponse, json, requireSession } from "@/lib/api";
import { getCachedTriageForUnread, runTriage } from "@/lib/triage";

// GET /api/triage: cached results for unread mail from the last 3 days (no Gemini call).
export async function GET() {
  const denied = await requireSession();
  if (denied) return denied;
  try {
    return json(await getCachedTriageForUnread());
  } catch (err) {
    return errorResponse(err);
  }
}

// POST /api/triage: triage untriaged unread mail from the last 3 days (max 50) in one batched Gemini request.
export async function POST() {
  const denied = await requireSession();
  if (denied) return denied;
  try {
    return json(await runTriage());
  } catch (err) {
    return errorResponse(err);
  }
}
