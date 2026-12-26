import { z } from "zod";
import { errorResponse, isGmailId, json, requireSession } from "@/lib/api";
import { sendMessage } from "@/lib/gmail";
import { formatAddressList } from "@/lib/mime";

const Body = z.object({
  to: z.string().trim().min(3).max(2000),
  subject: z.string().max(998),
  body: z.string().max(200_000),
  replyToMessageId: z.string().optional(),
  // Set only by the UI after the user clicks "Send" in the confirm dialog.
  confirmed: z.literal(true),
});

// POST /api/gmail/send  (browser session only; the agent API has no send endpoint)
export async function POST(req: Request) {
  const denied = await requireSession();
  if (denied) return denied;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: "Invalid request: to, subject, body and confirmed=true are required." }, 400);
  }
  const { to, subject, body, replyToMessageId } = parsed.data;
  if (replyToMessageId && !isGmailId(replyToMessageId)) return json({ error: "Invalid replyToMessageId" }, 400);
  try {
    formatAddressList(to); // validate recipients before calling Gmail
  } catch (e) {
    return json({ error: (e as Error).message }, 400);
  }
  try {
    return json(await sendMessage({ to, subject, body, replyToMessageId }));
  } catch (err) {
    return errorResponse(err);
  }
}
