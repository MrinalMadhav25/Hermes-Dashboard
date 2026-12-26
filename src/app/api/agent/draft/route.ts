import { z } from "zod";
import { errorResponse, isGmailId, json, requireAgentKey } from "@/lib/api";
import { createDraft } from "@/lib/gmail";
import { formatAddressList } from "@/lib/mime";

const Body = z.object({
  to: z.string().trim().min(3).max(2000),
  subject: z.string().max(998),
  body: z.string().max(200_000),
  threadId: z.string().optional(),
});

// POST /api/agent/draft {to, subject, body, threadId?}  (header: x-agent-key)
// Creates a Gmail DRAFT only. There is deliberately no send endpoint for the agent.
export async function POST(req: Request) {
  const denied = requireAgentKey(req);
  if (denied) return denied;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: "Invalid body: expected {to, subject, body, threadId?}", issues: parsed.error.issues }, 400);
  }
  const { to, subject, body, threadId } = parsed.data;
  if (threadId && !isGmailId(threadId)) return json({ error: "Invalid threadId" }, 400);
  try {
    formatAddressList(to);
  } catch (e) {
    return json({ error: (e as Error).message }, 400);
  }
  try {
    const draft = await createDraft({ to, subject, body, threadId });
    return json({ id: draft.id, messageId: draft.messageId, threadId: draft.threadId }, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
