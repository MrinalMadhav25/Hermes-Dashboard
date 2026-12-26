import { errorResponse, json, requireAgentKey } from "@/lib/api";
import { agentMessages } from "@/lib/agent";
import { UNREAD_QUERY } from "@/lib/triage";

// GET /api/agent/unread?limit=20[&body=false][&maxChars=8000]   (header: x-agent-key)
export async function GET(req: Request) {
  const denied = requireAgentKey(req);
  if (denied) return denied;
  try {
    return json(await agentMessages(UNREAD_QUERY, new URL(req.url)));
  } catch (err) {
    return errorResponse(err);
  }
}
