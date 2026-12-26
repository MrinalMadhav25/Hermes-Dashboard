import { errorResponse, json, requireSession } from "@/lib/api";
import { getTriageFor } from "@/lib/db";
import { listMessages } from "@/lib/gmail";

// GET /api/gmail/messages?q=<gmail query>&pageToken=<token>
export async function GET(req: Request) {
  const denied = await requireSession();
  if (denied) return denied;
  try {
    const url = new URL(req.url);
    const q = url.searchParams.get("q")?.trim() || "in:inbox";
    const pageToken = url.searchParams.get("pageToken") ?? undefined;
    const page = await listMessages({ q, pageToken, maxResults: 25 });
    const triage = getTriageFor(page.messages.map((m) => m.id));
    return json({
      ...page,
      messages: page.messages.map((m) => {
        const t = triage.get(m.id);
        return { ...m, triage: t ? { priority: t.priority, summary: t.summary, suggestedAction: t.suggestedAction } : null };
      }),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
