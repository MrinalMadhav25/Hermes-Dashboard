"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { JOB_SOURCES, JOB_STATUSES, SOURCE_LABELS, type Job, type JobSource, type JobStatus } from "@/lib/job-types";
import { domainOf } from "@/lib/text";
import { JOBS_CHANGED_EVENT } from "./nav";
import { api, ApiClientError, ErrorBanner, formatDate, PageHeader, Spinner } from "./ui";

const STATUS_STYLE: Record<JobStatus, string> = {
  new: "text-indigo-200",
  saved: "text-amber-200",
  applied: "text-emerald-300",
  skipped: "text-zinc-500",
};

function scoreClass(score: number) {
  if (score >= 80) return "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30";
  if (score >= 70) return "bg-lime-500/15 text-lime-300 ring-lime-500/30";
  if (score >= 50) return "bg-amber-500/15 text-amber-300 ring-amber-500/30";
  return "bg-zinc-500/15 text-zinc-400 ring-zinc-500/30";
}

const selectCls =
  "rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100 focus:border-indigo-500 focus:outline-none";

export function JobsView() {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [status, setStatus] = useState<JobStatus | "all">("all");
  const [source, setSource] = useState<JobSource | "all">("all");
  const [minScore, setMinScore] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<{ jobs: Job[] }>("/api/jobs")
      .then((data) => !cancelled && setJobs(data.jobs))
      .catch((err: Error) => !cancelled && setError(err));
    return () => {
      cancelled = true;
    };
  }, []);

  const visible = useMemo(
    () =>
      (jobs ?? []).filter(
        (j) => (status === "all" || j.status === status) && (source === "all" || j.source === source) && j.score >= minScore,
      ),
    [jobs, status, source, minScore],
  );

  async function changeStatus(job: Job, next: JobStatus) {
    const previous = job.status;
    setJobs((list) => list?.map((j) => (j.id === job.id ? { ...j, status: next } : j)) ?? null);
    try {
      await api(`/api/jobs/${job.id}`, { method: "PATCH", body: { status: next } });
      window.dispatchEvent(new Event(JOBS_CHANGED_EVENT));
    } catch (err) {
      setJobs((list) => list?.map((j) => (j.id === job.id ? { ...j, status: previous } : j)) ?? null);
      setError(err as ApiClientError);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Jobs">
        <label className="flex items-center gap-1.5 text-xs text-zinc-400">
          Status
          <select className={selectCls} value={status} onChange={(e) => setStatus(e.target.value as JobStatus | "all")}>
            <option value="all">All</option>
            {JOB_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-xs text-zinc-400">
          Source
          <select className={selectCls} value={source} onChange={(e) => setSource(e.target.value as JobSource | "all")}>
            <option value="all">All</option>
            {JOB_SOURCES.map((s) => (
              <option key={s} value={s}>
                {SOURCE_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-xs text-zinc-400">
          Min score
          <input
            type="number"
            min={0}
            max={100}
            step={5}
            value={minScore}
            onChange={(e) => setMinScore(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
            className={`${selectCls} w-20`}
          />
        </label>
      </PageHeader>

      <div className="min-h-0 flex-1 overflow-auto">
        {error && (
          <div className="px-6 pt-4">
            <ErrorBanner error={error} onDismiss={() => setError(null)} />
          </div>
        )}
        {jobs === null && !error && <Spinner />}
        {jobs !== null && jobs.length === 0 && (
          <p className="px-6 py-10 text-center text-sm text-zinc-500">
            No jobs yet. Ask Hermes to run the job-scout skill.
          </p>
        )}
        {jobs !== null && jobs.length > 0 && (
          <>
            <p className="px-6 pt-3 text-xs text-zinc-500">
              Showing {visible.length} of {jobs.length} · highest score first
            </p>
            <table className="mt-2 w-full min-w-[860px] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-zinc-500">
                <tr className="border-b border-zinc-800">
                  <th className="w-8 py-2 pl-6" />
                  <th className="py-2 pr-3">Score</th>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2 pr-3">Location</th>
                  <th className="py-2 pr-3">Stipend</th>
                  <th className="py-2 pr-3">Source</th>
                  <th className="py-2 pr-3">Found</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-6">Link</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((job) => (
                  <JobRow
                    key={job.id}
                    job={job}
                    open={expanded === job.id}
                    onToggle={() => setExpanded((id) => (id === job.id ? null : job.id))}
                    onStatus={(next) => changeStatus(job, next)}
                  />
                ))}
              </tbody>
            </table>
            {visible.length === 0 && (
              <p className="px-6 py-8 text-center text-sm text-zinc-500">No jobs match these filters.</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function JobRow({
  job,
  open,
  onToggle,
  onStatus,
}: {
  job: Job;
  open: boolean;
  onToggle: () => void;
  onStatus: (next: JobStatus) => void;
}) {
  // /go/<code> links are the dashboard's own short links for long email click-trackers.
  const domain = job.url ? (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/go\//.test(job.url) ? "email link" : domainOf(job.url)) : null;
  return (
    <Fragment>
      <tr className={`border-b border-zinc-800/70 align-top ${open ? "bg-zinc-900/60" : "hover:bg-zinc-900/40"}`}>
        <td className="py-2.5 pl-6">
          <button
            onClick={onToggle}
            aria-expanded={open}
            aria-label={open ? "Hide details" : "Show details"}
            className="text-zinc-500 hover:text-zinc-200"
          >
            {open ? "▾" : "▸"}
          </button>
        </td>
        <td className="py-2.5 pr-3">
          <span className={`inline-flex rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums ring-1 ring-inset ${scoreClass(job.score)}`}>
            {job.score}
          </span>
        </td>
        <td className="py-2.5 pr-3">
          <button onClick={onToggle} className="text-left">
            <span className="font-medium text-zinc-100">{job.title}</span>
            <span className="text-zinc-400"> @ {job.company}</span>
          </button>
        </td>
        <td className="py-2.5 pr-3 text-zinc-400">{job.location || "—"}</td>
        <td className="py-2.5 pr-3 text-zinc-300">{job.stipend || <span className="text-zinc-600">—</span>}</td>
        <td className="whitespace-nowrap py-2.5 pr-3 text-zinc-400">{SOURCE_LABELS[job.source]}</td>
        <td className="whitespace-nowrap py-2.5 pr-3 text-zinc-500">{formatDate(job.created_at)}</td>
        <td className="py-2.5 pr-3">
          <select
            aria-label={`Status for ${job.title} at ${job.company}`}
            value={job.status}
            onChange={(e) => onStatus(e.target.value as JobStatus)}
            className={`rounded-md border border-zinc-700 bg-zinc-900 px-1.5 py-1 text-xs focus:border-indigo-500 focus:outline-none ${STATUS_STYLE[job.status]}`}
          >
            {JOB_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </td>
        <td className="whitespace-nowrap py-2.5 pr-6">
          {job.url && domain ? (
            <a
              href={job.url}
              target="_blank"
              rel="noopener noreferrer"
              title={job.url}
              className="text-indigo-300 hover:text-indigo-200 hover:underline"
            >
              {domain} ↗
            </a>
          ) : (
            <span className="text-zinc-600">—</span>
          )}
        </td>
      </tr>
      {open && (
        <tr className="border-b border-zinc-800 bg-zinc-900/60">
          <td />
          <td colSpan={8} className="pb-5 pr-6 pt-1">
            <JobDetails job={job} />
          </td>
        </tr>
      )}
    </Fragment>
  );
}

function JobDetails({ job }: { job: Job }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        <Section title="Why it fits">{job.reasons || "—"}</Section>
        <Section title="Resume to send">{job.resume_variant || "—"}</Section>
        <Section title="CV notes">{job.cv_notes || "—"}</Section>
      </div>
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <h3 className="text-xs font-medium uppercase tracking-wide text-zinc-500">Cover letter</h3>
          {job.cover_letter && <CopyButton text={job.cover_letter} />}
        </div>
        {job.cover_letter ? (
          <div className="whitespace-pre-wrap rounded-md border border-zinc-800 bg-zinc-950 p-3 text-sm leading-relaxed text-zinc-200">
            {job.cover_letter}
          </div>
        ) : (
          <p className="text-sm text-zinc-500">None. job-scout writes cover letters for the top 3 jobs scoring 70 or more.</p>
        )}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: string }) {
  return (
    <div>
      <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-500">{title}</h3>
      <p className="whitespace-pre-wrap text-sm text-zinc-300">{children}</p>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2000);
  }
  return (
    <button
      onClick={copy}
      className="rounded-md bg-zinc-800 px-2 py-1 text-xs font-medium text-zinc-100 ring-1 ring-inset ring-zinc-700 hover:bg-zinc-700"
    >
      {state === "copied" ? "Copied ✓" : state === "failed" ? "Copy failed" : "Copy"}
    </button>
  );
}
