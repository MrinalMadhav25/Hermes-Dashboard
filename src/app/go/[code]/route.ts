import { json } from "@/lib/api";
import { isShortCode, resolveShortLink } from "@/lib/short-links";

// GET /go/:code: redirects to a long job link saved by /api/agent/jobs/candidates.
// Not under /api/agent, so the proxy requires a signed-in browser session.
export async function GET(_req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const url = isShortCode(code) ? resolveShortLink(code) : null;
  if (!url) return json({ error: "Unknown or expired link" }, 404);
  return new Response(null, {
    status: 302,
    headers: { Location: url, "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" },
  });
}
