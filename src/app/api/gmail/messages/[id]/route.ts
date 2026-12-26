import { errorResponse, isGmailId, json, requireSession } from "@/lib/api";
import { getTriageFor } from "@/lib/db";
import { getMessage } from "@/lib/gmail";

// GET /api/gmail/messages/:id
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!isGmailId(id)) return json({ error: "Invalid message id" }, 400);
  try {
    const message = await getMessage(id);
    const t = getTriageFor([id]).get(id);
    return json({
      ...message,
      triage: t ? { priority: t.priority, summary: t.summary, suggestedAction: t.suggestedAction } : null,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
