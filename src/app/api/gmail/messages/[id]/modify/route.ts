import { z } from "zod";
import { errorResponse, isGmailId, json, requireSession } from "@/lib/api";
import { modifyMessage } from "@/lib/gmail";

const Body = z.object({ action: z.enum(["read", "unread", "archive"]) });

// POST /api/gmail/messages/:id/modify  { action: "read" | "unread" | "archive" }
// There is intentionally no delete/trash action.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!isGmailId(id)) return json({ error: "Invalid message id" }, 400);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "action must be read, unread or archive" }, 400);
  try {
    return json(await modifyMessage(id, parsed.data.action));
  } catch (err) {
    return errorResponse(err);
  }
}
