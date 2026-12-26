import { describe, expect, it } from "vitest";
import { jobId } from "./job-id";
import {
  capNewest,
  dedupeJobs,
  fitEmailsToBudget,
  isInternTitle,
  isLocationAllowed,
  isNonJobSubject,
  normalizeAshby,
  normalizeGreenhouse,
  normalizeLever,
  parseWatchlist,
  toBoardJob,
  unwrapUrl,
} from "./job-filters";

const loc = (locations: string[], remote = false, countryIndia = false) => ({ locations, remote, countryIndia });

describe("isInternTitle", () => {
  it.each([
    "Software Engineering Intern",
    "SDE Internship - Summer 2027",
    "AI Engineer (Interns)",
    "Co-op, Backend",
    "Coop Student - Data",
    "Graduate Trainee",
    "Apprentice Developer",
    "Student Researcher",
    "Summer Analyst",
    "INTERN - Full Stack",
  ])("keeps %s", (title) => expect(isInternTitle(title)).toBe(true));

  it.each([
    "Senior Software Engineer",
    "Internal Tools Engineer",
    "International Sales Manager",
    "Software Engineer II",
    "Staff Data Scientist",
  ])("drops %s", (title) => expect(isInternTitle(title)).toBe(false));
});

describe("isLocationAllowed", () => {
  it.each([
    ["Bengaluru, India"],
    ["Bengaluru-VTP, India"],
    ["Bangalore"],
    ["Gurgaon"],
    ["tamil nadu"],
    ["Remote"],
    ["Fully Remote"],
    ["Remote - India"],
    ["Remote (APAC)"],
    ["Remote, Asia-Pacific"],
    ["Anywhere"],
    ["Worldwide"],
    ["New York; Bengaluru"],
    ["Remote - US | Hyderabad"],
  ])("keeps %s", (where) => expect(isLocationAllowed(loc([where]))).toBe(true));

  it.each([
    ["Remote - US"],
    ["Remote (US only)"],
    ["Remote, EMEA only"],
    ["Remote - Canada"],
    ["San Francisco, CA"],
    ["London"],
    ["Indianapolis, IN"],
    ["Hybrid"],
  ])("drops %s", (where) => expect(isLocationAllowed(loc([where]))).toBe(false));

  it("treats the remote flag plus a foreign country as restricted", () => {
    expect(isLocationAllowed(loc(["United States"], true))).toBe(false);
    expect(isLocationAllowed(loc(["Pune"], true))).toBe(true);
  });

  it("keeps any job with one qualifying location among several", () => {
    expect(isLocationAllowed(loc(["Berlin", "Toronto", "Noida"]))).toBe(true);
    expect(isLocationAllowed(loc(["Berlin", "Toronto"]))).toBe(false);
  });

  it("trusts the feed's India country code and keeps jobs with no location", () => {
    expect(isLocationAllowed(loc(["Somewhere Unlisted"], false, true))).toBe(true);
    expect(isLocationAllowed(loc([]))).toBe(true);
  });
});

describe("isNonJobSubject", () => {
  it.each(["New blog post: 5 resume tips", "Weekly quiz is live", "Free course on LLMs", "Join our webinar on Thursday"])(
    "skips %s",
    (s) => expect(isNonJobSubject(s)).toBe(true),
  );
  it.each(["Software Engineer Intern at Acme and 5 more jobs", "New internships matching your profile"])(
    "keeps %s",
    (s) => expect(isNonJobSubject(s)).toBe(false),
  );
});

describe("parseWatchlist", () => {
  it("reads ats:slug lines, skips comments and blanks, dedupes and reports bad lines", () => {
    const { feeds, invalid } = parseWatchlist(
      "# comment\n\ngreenhouse:stripe\r\nLever: cred\nashby:atlan\ngreenhouse:Stripe\nworkday:foo\ngreenhouse:bad/slug\n",
    );
    expect(feeds).toEqual([
      { ats: "greenhouse", slug: "stripe" },
      { ats: "lever", slug: "cred" },
      { ats: "ashby", slug: "atlan" },
    ]);
    expect(invalid).toEqual(["workday:foo", "greenhouse:bad/slug"]);
  });
});

describe("feed normalization", () => {
  it("normalizes Greenhouse jobs", () => {
    const [job] = normalizeGreenhouse(
      {
        jobs: [
          {
            title: "SDE Intern",
            company_name: "Groww",
            location: { name: "Bengaluru, India" },
            absolute_url: "https://job-boards.greenhouse.io/groww/jobs/1?gh_src=abc&utm_source=x",
            first_published: "2026-12-10T10:00:00Z",
          },
        ],
      },
      "groww",
    );
    expect(toBoardJob(job)).toEqual({
      title: "SDE Intern",
      company: "Groww",
      location: "Bengaluru, India",
      url: "https://job-boards.greenhouse.io/groww/jobs/1?gh_src=abc",
      source: "greenhouse",
      posted: "2026-12-10",
    });
  });

  it("normalizes Lever jobs with remote flag, country and salary", () => {
    const [job] = normalizeLever(
      [
        {
          text: "AI Engineer Intern",
          hostedUrl: "https://jobs.lever.co/cred/abc",
          categories: { location: "Bengaluru", allLocations: ["Bengaluru", "Remote"] },
          workplaceType: "remote",
          country: "IN",
          createdAt: Date.parse("2026-12-01T00:00:00Z"),
          salaryRange: { min: 25000, max: 30000, currency: "INR", interval: "per-month-salary" },
        },
      ],
      "cred",
    );
    expect(job.company).toBe("cred");
    expect(job.remote).toBe(true);
    expect(job.countryIndia).toBe(true);
    expect(job.location).toBe("Bengaluru; Remote");
    expect(job.stipend).toBe("INR 25,000–30,000/month");
    expect(job.posted).toBe("2026-12-01");
  });

  it("normalizes Ashby jobs and skips unlisted ones", () => {
    const jobs = normalizeAshby(
      {
        jobs: [
          {
            title: "Research Intern",
            jobUrl: "https://jobs.ashbyhq.com/atlan/1",
            location: "United States",
            secondaryLocations: [{ location: "Remote" }],
            isRemote: true,
            publishedAt: "2026-12-14T16:15:23.019+00:00",
            compensation: { compensationTierSummary: "$2K – $3K per month" },
          },
          { title: "Hidden Intern", jobUrl: "https://jobs.ashbyhq.com/atlan/2", isListed: false },
        ],
      },
      "atlan",
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0].location).toBe("United States; Remote");
    expect(jobs[0].stipend).toBe("$2K – $3K per month");
    expect(isLocationAllowed(jobs[0])).toBe(true); // the plain "Remote" location qualifies
  });

  it("ignores malformed feed data instead of throwing", () => {
    expect(normalizeGreenhouse(null, "x")).toEqual([]);
    expect(normalizeLever({ not: "an array" }, "x")).toEqual([]);
    expect(normalizeAshby({ jobs: [null, { title: "No URL Intern" }] }, "x")).toEqual([]);
  });
});

describe("unwrapUrl", () => {
  it("unwraps Google Alerts and Outlook Safe Links without a network request", () => {
    expect(
      unwrapUrl(
        "https://www.google.com/url?rct=j&sa=t&url=https://www.linkedin.com/jobs/view/123/&ct=ga&cd=X&usg=Y",
      ),
    ).toBe("https://www.linkedin.com/jobs/view/123/");
    expect(
      unwrapUrl(
        "https://nam12.safelinks.protection.outlook.com/?url=https%3A%2F%2Fjobs.lever.co%2Fcred%2Fabc&data=05",
      ),
    ).toBe("https://jobs.lever.co/cred/abc");
  });

  it("unwraps trackers that pass the destination as ?redirect= (Naukri)", () => {
    expect(
      unwrapUrl("https://dl.naukri.com/?data=AAAA&redirect=https%3A%2F%2Fwww.naukri.com%2Fjob-listings-sde-intern-123%3Fsrc%3Demail"),
    ).toBe("https://www.naukri.com/job-listings-sde-intern-123?src=email");
  });

  it("leaves other links alone", () => {
    expect(unwrapUrl("https://tr.naukri.com/abc?x=1")).toBe("https://tr.naukri.com/abc?x=1");
    expect(unwrapUrl("https://moe.api-03.moengage.com/v1/emailclick?q=opaque123")).toBe(
      "https://moe.api-03.moengage.com/v1/emailclick?q=opaque123",
    );
    expect(unwrapUrl("https://example.com/?redirect=/relative/path")).toBe("https://example.com/?redirect=/relative/path");
    expect(unwrapUrl("https://www.google.com/search?q=jobs")).toBe("https://www.google.com/search?q=jobs");
    expect(unwrapUrl("not a url")).toBe("not a url");
  });
});

describe("dedupeJobs", () => {
  const job = (url: string | null, title = "SDE Intern", company = "Acme") => ({ url, title, company });

  it("drops jobs already saved, matching URL variants by the same id the jobs table uses", () => {
    const saved = new Set([jobId(job("https://www.linkedin.com/jobs/view/123/"))]);
    const { kept, alreadySaved } = dedupeJobs(
      [
        job("http://linkedin.com/comm/jobs/view/123?trackingId=abc"),
        job("https://linkedin.com/jobs/view/123#apply"),
        job("https://jobs.lever.co/acme/999"),
      ],
      saved,
    );
    expect(alreadySaved).toBe(2);
    expect(kept.map((j) => j.url)).toEqual(["https://jobs.lever.co/acme/999"]);
  });

  it("falls back to title + company when there is no URL, ignoring case and spacing", () => {
    const saved = new Set([jobId(job(null, "SDE Intern", "Acme"))]);
    const { kept, alreadySaved } = dedupeJobs([job(null, "  sde   intern ", "ACME"), job(null, "ML Intern", "Acme")], saved);
    expect(alreadySaved).toBe(1);
    expect(kept.map((j) => j.title)).toEqual(["ML Intern"]);
  });

  it("removes duplicates within the list and keeps the first", () => {
    const { kept, duplicates } = dedupeJobs(
      [job("https://jobs.lever.co/acme/1", "First"), job("https://jobs.lever.co/acme/1/", "Second")],
      new Set(),
    );
    expect(duplicates).toBe(1);
    expect(kept.map((j) => j.title)).toEqual(["First"]);
  });
});

describe("capNewest", () => {
  it("keeps the newest jobs first and puts undated ones last", () => {
    const jobs = [
      { id: "old", postedMs: 1 },
      { id: "undated", postedMs: null },
      { id: "new", postedMs: 3 },
      { id: "mid", postedMs: 2 },
    ];
    expect(capNewest(jobs, 3).map((j) => j.id)).toEqual(["new", "mid", "old"]);
    expect(capNewest(jobs, 10).map((j) => j.id)).toEqual(["new", "mid", "old", "undated"]);
  });
});

describe("fitEmailsToBudget", () => {
  const full = ["a ".repeat(2000).trim(), "b ".repeat(2000).trim(), "c ".repeat(2000).trim()];
  const emails = full.map((b, i) => ({ id: String(i), body: b.slice(0, 3000) }));
  const sizeOf = (es: { body: string }[]) => JSON.stringify(es).length;

  it("leaves a response that already fits alone", () => {
    const fit = fitEmailsToBudget(emails, full, sizeOf, 100_000);
    expect(fit).toEqual({ emails, bodyChars: 3000, dropped: 0 });
  });

  it("shortens bodies evenly before dropping anything", () => {
    const fit = fitEmailsToBudget(emails, full, sizeOf, 5000);
    expect(fit.dropped).toBe(0);
    expect(fit.bodyChars).toBeLessThan(3000);
    expect(sizeOf(fit.emails)).toBeLessThanOrEqual(5000);
    expect(new Set(fit.emails.map((e) => e.body.length)).size).toBe(1);
  });

  it("drops the oldest (last) emails once bodies are at the minimum", () => {
    const fit = fitEmailsToBudget(emails, full, sizeOf, 1200, { minBodyChars: 500 });
    expect(fit.bodyChars).toBe(500);
    expect(fit.dropped).toBe(1);
    expect(fit.emails.map((e) => e.id)).toEqual(["0", "1"]);
  });
});
