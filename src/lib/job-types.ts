// Shared by the server (validation, DB) and the /jobs page. No imports: safe in client code.

export const JOB_SOURCES = ["linkedin_email", "naukri_email", "other_email", "greenhouse", "lever", "ashby"] as const;
export type JobSource = (typeof JOB_SOURCES)[number];

export const JOB_STATUSES = ["new", "saved", "applied", "skipped"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const SOURCE_LABELS: Record<JobSource, string> = {
  linkedin_email: "LinkedIn email",
  naukri_email: "Naukri email",
  other_email: "Other email",
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
};

/** A saved job as the API returns it (snake_case, matching what the agent POSTs). */
export type Job = {
  id: string;
  title: string;
  company: string;
  location: string;
  url: string | null;
  source: JobSource;
  score: number;
  reasons: string;
  resume_variant: string;
  cover_letter: string | null;
  cv_notes: string | null;
  stipend: string | null;
  status: JobStatus;
  created_at: string; // ISO 8601
};

export function isJobStatus(value: unknown): value is JobStatus {
  return typeof value === "string" && (JOB_STATUSES as readonly string[]).includes(value);
}
