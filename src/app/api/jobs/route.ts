import { errorResponse, json, requireSession } from "@/lib/api";
import { listJobsByScore } from "@/lib/jobs";

// GET /api/jobs: every saved job for the /jobs page, highest score first.
export async function GET() {
  const denied = await requireSession();
  if (denied) return denied;
  try {
    return json({ jobs: listJobsByScore(5000) });
  } catch (err) {
    return errorResponse(err);
  }
}
