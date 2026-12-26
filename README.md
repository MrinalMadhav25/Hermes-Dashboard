# Hermes Dashboard

A single-user, local-only Gmail dashboard: inbox, message view, compose/reply, Gemini triage and
draft replies, plus a small key-protected API for a local agent. It runs only on
`http://localhost:3000` (the server binds to `127.0.0.1`).

- Next.js 16 (App Router, Cache Components), TypeScript, Tailwind
- Auth.js v5 (Google), tokens stored server-side in SQLite (`./data/app.db`)
- Gmail via `googleapis`, Gemini via `@google/genai`

**Safety rails:** there is no delete or trash action anywhere. Sending needs an explicit confirm
dialog in the UI. Gemini only fills the compose form and never sends. The agent API can create
drafts but cannot send.

## Local setup

### 1. Google Cloud OAuth client

1. Go to <https://console.cloud.google.com/> and create a project (or pick an existing one).
2. **APIs & Services → Library**: enable the **Gmail API**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform):
   - User type: **External**. App name and your email as the support contact.
   - **Data access / Scopes**: add `openid`, `email`, `profile`, `.../auth/gmail.readonly`,
     `.../auth/gmail.modify`, `.../auth/gmail.compose`.
   - **Audience / Test users**: add your own Gmail address. Leave the app in **Testing**.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**
   - Authorized JavaScript origin: `http://localhost:3000`
   - Authorized redirect URI: `http://localhost:3000/api/auth/callback/google`
5. Copy the client ID and secret into `.env.local`.

> **Testing-mode caveat:** while the consent screen is in *Testing*, Google expires refresh tokens
> for Gmail scopes after **7 days**. When that happens, Settings shows a token error and API calls
> return `401` with `code: "google_auth"`. Sign in again to fix it.

### 2. Environment variables

```bash
cp .env.example .env.local
```

| Variable             | Purpose                                                               |
| -------------------- | --------------------------------------------------------------------- |
| `AUTH_SECRET`        | Auth.js cookie/JWT encryption key (`npx auth secret` generates one)    |
| `AUTH_URL`           | `http://localhost:3000`: pins Auth.js to localhost so callbacks match Google |
| `AUTH_GOOGLE_ID`     | OAuth client ID                                                       |
| `AUTH_GOOGLE_SECRET` | OAuth client secret                                                   |
| `GEMINI_API_KEY`     | Gemini API key from <https://aistudio.google.com/apikey>              |
| `GEMINI_MODEL`       | e.g. `gemini-flash-lite-latest` (the app calls the `v1beta` API, so `-latest` aliases work) |
| `AGENT_API_KEY`      | Shared secret the agent sends as the `x-agent-key` header             |

### 3. Run

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # unit tests (job filters, dedupe, link unwrapping)
```

Open **http://localhost:3000** and click **Sign in with Google**. On sign-in, the access token, refresh token and expiry are
written to `./data/app.db`, which is git-ignored. `getGmailClient()` in
[src/lib/google.ts](src/lib/google.ts) refreshes the token automatically. That's why the agent API
keeps working with no browser open, even after you sign out of the UI.

The first Google account that signs in owns the dashboard; other accounts are rejected. To switch
accounts, stop the server and delete `./data/app.db`.

If your agent runs inside WSL2 or Docker, it may not reach Windows' `127.0.0.1`. Use WSL mirrored
networking, or change `-H 127.0.0.1` in `package.json` and protect the port accordingly.

## Features

| Area      | Where                                                                                     |
| --------- | ----------------------------------------------------------------------------------------- |
| Inbox     | `/`: latest 25, unread dot, pagination, Gmail-syntax search, hover actions               |
| Message   | `/message/:id`: sanitized HTML in a sandboxed iframe (remote images blocked until "Show images"), or linkified plain text; attachment names only |
| Actions   | Mark read/unread, archive (removes the `INBOX` label). No delete.                         |
| Compose   | `/compose`, `/compose?replyTo=:id`: confirm dialog shows To and Subject before sending    |
| Triage    | `/triage` or "Triage inbox": one batched Gemini call, zod-validated, cached by message id |
| Jobs      | `/jobs`: jobs saved by the job-scout skill, sorted by score, with stipend when listed; filter by status, source and min score; set a status per row; expand a row for reasons, CV notes and the cover letter (Copy button). The sidebar shows how many jobs saved today are still `new`. |
| AI draft  | "Draft reply" on a message: Gemini fills the compose form; you still review and confirm   |
| Settings  | Signed-in email, token expiry/refresh status, live Gmail check, Gemini/agent config       |

Triage only looks at **unread mail from the last 3 days** (Gmail query `is:unread newer_than:3d`).
It sends the sender, subject and first 500 characters of each message that isn't cached yet,
at most 50 per run. Older unread mail is never triaged. On a Gemini 429 the
app retries once after the server-suggested delay (capped at 10 s), then shows a "Rate limited"
message.

## Agent API

Every route under `/api/agent/*` requires the header `x-agent-key: $AGENT_API_KEY` and returns
`401` otherwise. Read endpoints take:

- `limit`: 1–50, default 20
- `body=false`: metadata only, which is faster
- `raw=true`: the original plain-text body, capped by `maxChars` (default 8000, max 50000)
- `links=true`: adds `links`, an array of `{text, url}` (details below)

By default `body` is **cleaned** with `cleanBodyForAI`: every URL becomes `[link:domain]`, and
unsubscribe/footer lines, long encoded strings and extra whitespace are removed. The result is
capped at 2,000 characters. Use `links=true` (or `raw=true`) when you need the actual URLs.

With `links=true`, each message gets a `links` array built from the HTML part's anchors
(anchor text + `href`; image-only anchors use the image's alt text). Mail with no HTML part
falls back to URLs in the plain text, labeled with the rest of their line. The list is cleaned:

- tracking query params are stripped (`utm_*`, `trackingId`, `refId`, `trk`, `trkEmail`,
  `lipi`, `midToken`, `midSig`, `eid`, `otpToken`, `fbclid`, `gclid`, `mc_cid`, `_hsenc`,
  `mkt_tok` and similar)
- duplicates are merged by cleaned URL, keeping the first non-empty text
- unsubscribe, preference, privacy/terms/help footer, social, app-store and text-less logo links are dropped
- at most 100 links per message

`links=true` works together with `body=false` if you only want the links:

```json
{
  "id": "18c…", "subject": "Senior Backend Engineer at Acme",
  "links": [
    { "text": "Senior Backend Engineer Acme Corp · Bengaluru",
      "url": "https://www.linkedin.com/comm/jobs/view/4012345678/" },
    { "text": "See all jobs",
      "url": "https://www.linkedin.com/comm/jobs/search?keywords=engineer&geoId=105214831" }
  ]
}
```

| Method | Path                         | Returns                                                         |
| ------ | ---------------------------- | --------------------------------------------------------------- |
| GET    | `/api/agent/unread?limit=20` | Unread inbox messages with plain-text body                      |
| GET    | `/api/agent/search?q=…`      | Messages matching a Gmail query, with plain-text body           |
| GET    | `/api/agent/triage`          | Cached triage results for unread mail from the last 3 days (no Gemini call) |
| POST   | `/api/agent/draft`           | `{to, subject, body, threadId?}` creates a Gmail **draft**, returns `{id, messageId, threadId}` |
| GET    | `/api/agent/jobs?since=…&limit=200` | Saved jobs, newest first (details below)                 |
| POST   | `/api/agent/jobs`            | `{jobs: [...]}` adds or updates jobs (details below)            |
| GET    | `/api/agent/jobs/candidates?days=1` | Everything job-scout needs for one run (details below)   |

There is intentionally no send endpoint for the agent.

### Jobs

Jobs live in the `jobs` table in `data/app.db`. A job's `id` is the SHA-1 of its normalized URL
(scheme, `www.`, trailing slash, tracking params and LinkedIn's `/comm/` prefix ignored), or of
`title|company` when there is no URL.

- `GET /api/agent/jobs?since=ISO_DATE&limit=200`: jobs first saved at or after `since`
  (optional), newest first. `limit` is 1–1000, default 200. Returns `{since, count, jobs}`.
- `POST /api/agent/jobs` with `{"jobs": [...]}` (max 200). Each job has `title`, `company`,
  `source` (`linkedin_email | naukri_email | other_email | greenhouse | lever | ashby`) and
  `score` (0–100), plus optional `location`, `url` (http/https only), `reasons`,
  `resume_variant` (max 40 chars), `cover_letter`, `cv_notes` and `stipend` (max 60 chars,
  the pay text as listed, e.g. `₹25,000/month` or `Unpaid`). The whole batch is validated
  with zod; any error returns `400` with the failing paths and nothing is saved. Returns
  `{received, inserted, updated, ids}`.
- Upsert by `id`: a known job gets the new title, score, source and so on, but a missing or
  empty `location`, `url`, `reasons`, `resume_variant`, `cover_letter`, `cv_notes` or
  `stipend` never erases a saved one. **The agent can't set
  `status`**: new jobs start as `new`, and only the `/jobs` page changes it, so a status you set
  is never overwritten. `created_at` keeps the first time the job was saved.
- The body may be UTF-8 (with or without BOM) or UTF-16, so a file written by Windows
  PowerShell's `Out-File` works.

```powershell
# PowerShell: jobs saved in the last 14 days
$since = (Get-Date).AddDays(-14).ToString("yyyy-MM-dd")
curl.exe -s -H "x-agent-key: $env:DASHBOARD_AGENT_KEY" "http://127.0.0.1:3000/api/agent/jobs?since=$since&limit=200"

# PowerShell: save jobs
$payload = @{ jobs = @(
  @{ title = "Backend Engineer"; company = "Acme"; location = "Bengaluru"
     url = "https://www.linkedin.com/jobs/view/4012345678/"; source = "linkedin_email"; score = 86
     reasons = "Go + Postgres match.`nBengaluru, full time."; resume_variant = "backend"
     cover_letter = "Dear Acme team, ..."; cv_notes = "Lead with the dashboard project."
     stipend = "₹25,000/month" }
) }
$file = Join-Path $env:TEMP "jobs.json"
$payload | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8 $file
curl.exe -s -X POST -H "x-agent-key: $env:DASHBOARD_AGENT_KEY" -H "Content-Type: application/json" --data-binary "@$file" "http://127.0.0.1:3000/api/agent/jobs"
```

### Job candidates

`GET /api/agent/jobs/candidates?days=1` does all of job-scout's collecting in one call, so the
agent only has to score. `days` is 1–30 (default 1). It returns compact JSON:

```json
{"days":1,"profile":"# Job profile ...",
 "emails":[{"id":"…","from":"…","subject":"…","date":"…","body":"…","links":[{"text":"…","url":"…"}]}],
 "boardJobs":[{"title":"…","company":"…","location":"…","url":"…","source":"lever","stipend":"…","posted":"2026-12-14"}],
 "warnings":[],"counts":{"emailsFound":3,"emails":3,"feeds":17,"feedsFailed":0,"boardJobsFetched":2431,"boardJobs":4,"…":0}}
```

- **`profile`** is `job-profile.md` from the Hermes home folder, so scoring needs no second tool
  call. The folder is `%LOCALAPPDATA%\hermes`, or `HERMES_HOME` if set.
- **Emails:** the job-alert Gmail search
  (`newer_than:<days>d (from:jobalerts-noreply@linkedin.com OR from:naukri.com OR …)`, newest 50).
  Emails whose subject looks like a blog, newsletter, quiz, course, webinar or workshop are
  skipped. `body` is cleaned (see `cleanBodyForAI`) and at most 3,000 characters. `links` has at
  most 30 entries per email.
- **Links are unwrapped without clicking them:** Google Alerts, Outlook Safe Links and trackers
  that pass the destination as `?redirect=`/`?url=` (Naukri) are replaced by their target, and
  tracking params are stripped. Opaque click trackers (Unstop's MoEngage links run to 1,400
  characters) become `http://localhost:3000/go/<code>`. That short link redirects to the original
  when you're signed in, so the model never reads or copies the long URL. Short links nothing
  points to are forgotten after 90 days.
- **Company boards:** every `greenhouse:`/`lever:`/`ashby:` line in `job-watchlist.txt` is fetched
  in parallel (10 s timeout each). Jobs are kept only if the title contains intern, internship,
  co-op, trainee, apprentice, student or summer as a whole word, and the location is India (any
  city or state), plain "Remote", Remote India/APAC/Asia, or Anywhere/Worldwide. Remote roles
  restricted to another country or region are dropped. A job with several locations is kept if
  any of them qualifies. At most the 60 newest are returned. Lever salary ranges and Ashby
  compensation summaries become `stipend`.
- **Dedupe:** board jobs and email links already in the `jobs` table (same id as POST uses) are
  removed. An email link also matches its original long URL, so jobs saved before unwrapping
  still count.
- **Failures don't fail the call:** a broken feed, a missing watchlist or profile, or a Gmail
  error becomes a line in `warnings`.
- **Size cap:** the response stays under `maxChars` (default 45,000), because Hermes gives the
  model at most 50,000 characters of terminal output and cuts the middle out of anything longer.
  Email bodies are shortened evenly first (down to 500 characters each), then the oldest emails
  are dropped, and `warnings` says so. A 7-day backfill usually needs the shortening. To keep
  full bodies, raise `tool_output.max_bytes` in Hermes's `config.yaml` and pass a larger `maxChars`.

```powershell
curl.exe -s -H "x-agent-key: $env:DASHBOARD_AGENT_KEY" "http://127.0.0.1:3000/api/agent/jobs/candidates?days=1"
```

The filters, link unwrapping, dedupe and size cap live in
[src/lib/job-filters.ts](src/lib/job-filters.ts) and are covered by `npm test`.

The `/jobs` page uses separate session-only routes (`GET /api/jobs`, `GET /api/jobs/new-count`,
`PATCH /api/jobs/:id`) that the agent key can't reach.

## Job sources and why

The job-scout skill finds roles from two kinds of source, both free and both safe for my accounts:

| Source | How it works | Coverage |
|---|---|---|
| Job alert emails | LinkedIn, Naukri, Unstop, Wellfound and others email new matches for my saved searches. job-scout reads them from Gmail through the dashboard API. | LinkedIn and the big Indian job boards, filtered by my saved searches |
| Google Alerts (X-ray) | Saved Google searches such as `site:linkedin.com/jobs/view "software engineer" "Bengaluru"` email new results. | Extra LinkedIn and company-board postings that Google has indexed |
| Company job boards | Public JSON feeds from Greenhouse, Lever and Ashby for the companies in `job-watchlist.txt`. | Jobs straight from the source, often before they reach LinkedIn |

**Why no LinkedIn scraping:** LinkedIn's User Agreement bans scraping and bots, and it restricts accounts it detects doing so, however slowly. My LinkedIn account matters during placements, so the agent never logs in to or browses LinkedIn. LinkedIn's own job alerts deliver its listings by email instead, and the agent reads those.

**Trade-offs:** alerts arrive once a day, so the digest is daily rather than real-time, and Google's index lags new postings by a day or more. Coverage grows by adding more saved alerts and more companies to the watchlist, with no code changes.
