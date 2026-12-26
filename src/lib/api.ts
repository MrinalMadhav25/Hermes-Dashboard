import "server-only";
import { timingSafeEqual } from "node:crypto";
import { auth } from "@/auth";
import { GeminiError, GeminiRateLimitError } from "./gemini";
import { GmailAuthError } from "./google";

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

/** Maps known errors to JSON responses with useful status codes. */
export function errorResponse(err: unknown) {
  if (err instanceof GmailAuthError) return json({ error: err.message, code: "google_auth" }, 401);
  if (err instanceof GeminiRateLimitError) return json({ error: err.message, code: "rate_limited" }, 429);
  if (err instanceof GeminiError) return json({ error: err.message, code: "gemini" }, 502);

  // googleapis errors carry a numeric `code` / `status`.
  const e = err as { code?: unknown; status?: unknown; message?: string };
  const status = typeof e?.status === "number" ? e.status : typeof e?.code === "number" ? e.code : 500;
  if (status === 404) return json({ error: "Not found" }, 404);
  if (status === 401) return json({ error: "Google rejected the access token. Sign in again.", code: "google_auth" }, 401);

  console.error(err);
  const message = err instanceof Error ? err.message : "Internal error";
  return json({ error: message }, status >= 400 && status < 600 ? status : 500);
}

/** Guard for UI routes: requires an Auth.js browser session. */
export async function requireSession() {
  const session = await auth();
  if (!session?.user) return json({ error: "Not signed in" }, 401);
  return null;
}

/** Guard for /api/agent/*: requires header x-agent-key === AGENT_API_KEY (constant-time). */
export function requireAgentKey(req: Request) {
  const expected = process.env.AGENT_API_KEY;
  const given = req.headers.get("x-agent-key");
  if (!expected || !given) return json({ error: "Unauthorized" }, 401);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return json({ error: "Unauthorized" }, 401);
  return null;
}

export function clampInt(value: string | null, fallback: number, min: number, max: number) {
  const n = Number.parseInt(value ?? "", 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Gmail message/thread ids are hex strings. */
export function isGmailId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(id);
}
