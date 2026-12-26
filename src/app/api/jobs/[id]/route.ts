import { z } from "zod";
import { errorResponse, json, requireSession } from "@/lib/api";
import { JOB_STATUSES } from "@/lib/job-types";
import { isJobId, setJobStatus } from "@/lib/jobs";

const Body = z.object({ status: z.enum(JOB_STATUSES) });

// PATCH /api/jobs/:id {status}: the only way a job's status changes (the agent API can't).
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!isJobId(id)) return json({ error: "Invalid job id" }, 400);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: `status must be one of: ${JOB_STATUSES.join(", ")}` }, 400);
  try {
    if (!setJobStatus(id, parsed.data.status)) return json({ error: "Not found" }, 404);
    return json({ id, status: parsed.data.status });
  } catch (err) {
    return errorResponse(err);
  }
}
