import { auth } from "@/auth";
import { json } from "@/lib/api";
import { geminiModel } from "@/lib/gemini";
import { getProfile } from "@/lib/gmail";
import { getTokenStatus } from "@/lib/google";

// GET /api/gmail/status: signed-in user, stored token state and a live Gmail check.
// Never returns token values.
export async function GET() {
  const session = await auth();
  if (!session?.user) return json({ error: "Not signed in" }, 401);

  let live: { ok: boolean; error?: string; messagesTotal?: number | null } = { ok: false };
  try {
    const p = await getProfile();
    live = { ok: true, messagesTotal: p.messagesTotal ?? null };
  } catch (err) {
    live = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  return json({
    sessionEmail: session.user.email ?? null,
    token: getTokenStatus(), // read after the live check so a refresh shows up
    live,
    gemini: { model: geminiModel(), configured: Boolean(process.env.GEMINI_API_KEY) },
    agentApi: { configured: Boolean(process.env.AGENT_API_KEY) },
  });
}
