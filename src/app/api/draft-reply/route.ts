import { z } from "zod";
import { errorResponse, isGmailId, json, requireSession } from "@/lib/api";
import { draftReply } from "@/lib/gemini";
import { getMessage } from "@/lib/gmail";
import { getAccount } from "@/lib/db";
import { replySubject } from "@/lib/mime";
import { cleanBodyForAI } from "@/lib/text";

const Body = z.object({ messageId: z.string() });

// POST /api/draft-reply { messageId }: returns text for the compose form. Never sends.
export async function POST(req: Request) {
  const denied = await requireSession();
  if (denied) return denied;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !isGmailId(parsed.data.messageId)) return json({ error: "Invalid messageId" }, 400);
  try {
    const msg = await getMessage(parsed.data.messageId);
    const body = await draftReply({
      userEmail: getAccount()?.email ?? "",
      from: msg.from,
      subject: msg.subject,
      date: msg.date,
      body: cleanBodyForAI(msg.body || msg.snippet),
    });
    return json({
      to: msg.replyTo || msg.from,
      subject: replySubject(msg.subject),
      body,
      replyToMessageId: msg.id,
      threadId: msg.threadId,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
