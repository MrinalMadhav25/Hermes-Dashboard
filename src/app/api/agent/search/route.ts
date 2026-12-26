import { errorResponse, json, requireAgentKey } from "@/lib/api";
import { agentMessages } from "@/lib/agent";

// GET /api/agent/search?q=<gmail query>&limit=20[&body=false][&maxChars=8000]   (header: x-agent-key)
export async function GET(req: Request) {
  const denied = requireAgentKey(req);
  if (denied) return denied;
  const url = new URL(req.url);
  const q = url.searchParams.get("q")?.trim();
  if (!q) return json({ error: "Missing q (Gmail search query)" }, 400);
  if (q.length > 1000) return json({ error: "q is too long" }, 400);
  try {
    return json(await agentMessages(q, url));
  } catch (err) {
    return errorResponse(err);
  }
}
