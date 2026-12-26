import "server-only";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

/**
 * Local SQLite store (./data/app.db). Holds the single Google account's OAuth
 * tokens, the Gemini triage cache and saved job leads. Never import this from client code.
 */

const DATA_DIR = path.join(process.cwd(), "data");
const DB_PATH = path.join(DATA_DIR, "app.db");

const globalForDb = globalThis as unknown as { __hermesDb?: Database.Database; __hermesSchema?: string };

// Idempotent (CREATE ... IF NOT EXISTS). Re-applied whenever this text changes, so a
// dev server that hot-reloads a new table gets it without a restart.
const SCHEMA = `
    CREATE TABLE IF NOT EXISTS google_account (
      id               INTEGER PRIMARY KEY CHECK (id = 1),
      email            TEXT    NOT NULL,
      access_token     TEXT,
      refresh_token    TEXT,
      expires_at       INTEGER,          -- epoch ms
      scope            TEXT,
      last_refresh_at  INTEGER,          -- epoch ms
      last_error       TEXT,
      updated_at       INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS triage (
      message_id        TEXT PRIMARY KEY,
      thread_id         TEXT,
      sender            TEXT,
      subject           TEXT,
      date              TEXT,
      priority          TEXT NOT NULL,
      summary           TEXT NOT NULL,
      suggested_action  TEXT NOT NULL,
      model             TEXT,
      created_at        INTEGER NOT NULL
    );

    -- Job leads saved by the Hermes job-scout skill. status is only ever changed from the UI.
    CREATE TABLE IF NOT EXISTS jobs (
      id              TEXT PRIMARY KEY,   -- sha1 of normalized url, or of title|company
      title           TEXT NOT NULL,
      company         TEXT NOT NULL,
      location        TEXT NOT NULL DEFAULT '',
      url             TEXT,
      source          TEXT NOT NULL CHECK (source IN ('linkedin_email','naukri_email','other_email','greenhouse','lever','ashby')),
      score           INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
      reasons         TEXT NOT NULL DEFAULT '',
      resume_variant  TEXT NOT NULL DEFAULT '',
      cover_letter    TEXT,
      cv_notes        TEXT,
      stipend         TEXT,               -- as listed, e.g. "₹25,000/month" or "Unpaid"
      status          TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','saved','applied','skipped')),
      created_at      INTEGER NOT NULL    -- epoch ms, first time the job was saved
    );
    CREATE INDEX IF NOT EXISTS jobs_created_at ON jobs (created_at);

    -- Short local links (/go/:code) for long click-tracking URLs from alert emails, so the
    -- agent never has to read or copy them.
    CREATE TABLE IF NOT EXISTS short_links (
      code        TEXT PRIMARY KEY,   -- first 12 hex chars of sha1(url)
      url         TEXT NOT NULL,
      created_at  INTEGER NOT NULL
    );
`;

function open(): Database.Database {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");
  return db;
}

export function getDb(): Database.Database {
  // Reuse one connection across hot reloads in dev.
  if (!globalForDb.__hermesDb) globalForDb.__hermesDb = open();
  if (globalForDb.__hermesSchema !== SCHEMA) {
    globalForDb.__hermesDb.exec(SCHEMA);
    migrate(globalForDb.__hermesDb);
    globalForDb.__hermesSchema = SCHEMA;
  }
  return globalForDb.__hermesDb;
}

/** Columns added after a table was first created. ADD COLUMN keeps every existing row. */
const ADDED_COLUMNS: { table: string; column: string; type: string }[] = [
  { table: "jobs", column: "stipend", type: "TEXT" },
];

function migrate(db: Database.Database) {
  for (const { table, column, type } of ADDED_COLUMNS) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!columns.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

// ---------------------------------------------------------------------------
// Google account / tokens
// ---------------------------------------------------------------------------

export type StoredAccount = {
  email: string;
  access_token: string | null;
  refresh_token: string | null;
  expires_at: number | null;
  scope: string | null;
  last_refresh_at: number | null;
  last_error: string | null;
  updated_at: number;
};

export function getAccount(): StoredAccount | null {
  const row = getDb()
    .prepare(
      `SELECT email, access_token, refresh_token, expires_at, scope,
              last_refresh_at, last_error, updated_at
         FROM google_account WHERE id = 1`,
    )
    .get() as StoredAccount | undefined;
  return row ?? null;
}

/** Called on sign-in. Keeps the previous refresh token if Google didn't send a new one. */
export function saveAccountFromSignIn(input: {
  email: string;
  accessToken: string;
  refreshToken?: string | null;
  expiresAt: number;
  scope?: string | null;
}) {
  getDb()
    .prepare(
      `INSERT INTO google_account (id, email, access_token, refresh_token, expires_at, scope, last_error, updated_at)
       VALUES (1, @email, @accessToken, @refreshToken, @expiresAt, @scope, NULL, @now)
       ON CONFLICT(id) DO UPDATE SET
         email         = excluded.email,
         access_token  = excluded.access_token,
         refresh_token = COALESCE(excluded.refresh_token, google_account.refresh_token),
         expires_at    = excluded.expires_at,
         scope         = COALESCE(excluded.scope, google_account.scope),
         last_error    = NULL,
         updated_at    = excluded.updated_at`,
    )
    .run({
      email: input.email,
      accessToken: input.accessToken,
      refreshToken: input.refreshToken ?? null,
      expiresAt: input.expiresAt,
      scope: input.scope ?? null,
      now: Date.now(),
    });
}

export function saveRefreshedToken(input: {
  accessToken: string;
  expiresAt: number;
  refreshToken?: string | null;
}) {
  getDb()
    .prepare(
      `UPDATE google_account SET
         access_token    = @accessToken,
         expires_at      = @expiresAt,
         refresh_token   = COALESCE(@refreshToken, refresh_token),
         last_refresh_at = @now,
         last_error      = NULL,
         updated_at      = @now
       WHERE id = 1`,
    )
    .run({
      accessToken: input.accessToken,
      expiresAt: input.expiresAt,
      refreshToken: input.refreshToken ?? null,
      now: Date.now(),
    });
}

export function saveTokenError(message: string) {
  getDb()
    .prepare(`UPDATE google_account SET last_error = ?, updated_at = ? WHERE id = 1`)
    .run(message, Date.now());
}

// ---------------------------------------------------------------------------
// Triage cache
// ---------------------------------------------------------------------------

export type Priority = "urgent" | "reply_needed" | "fyi" | "junk";

export type TriageRow = {
  messageId: string;
  threadId: string | null;
  sender: string | null;
  subject: string | null;
  date: string | null;
  priority: Priority;
  summary: string;
  suggestedAction: string;
  model: string | null;
  createdAt: number;
};

const TRIAGE_SELECT = `SELECT message_id AS messageId, thread_id AS threadId, sender, subject, date,
         priority, summary, suggested_action AS suggestedAction, model, created_at AS createdAt
    FROM triage`;

export function getTriageFor(ids: string[]): Map<string, TriageRow> {
  const out = new Map<string, TriageRow>();
  if (ids.length === 0) return out;
  const db = getDb();
  // Chunk to stay well under SQLite's bound-parameter limit.
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = db
      .prepare(`${TRIAGE_SELECT} WHERE message_id IN (${chunk.map(() => "?").join(",")})`)
      .all(...chunk) as TriageRow[];
    for (const r of rows) out.set(r.messageId, r);
  }
  return out;
}

export function saveTriage(rows: Omit<TriageRow, "createdAt">[]) {
  const db = getDb();
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO triage
       (message_id, thread_id, sender, subject, date, priority, summary, suggested_action, model, created_at)
     VALUES (@messageId, @threadId, @sender, @subject, @date, @priority, @summary, @suggestedAction, @model, @createdAt)`,
  );
  const now = Date.now();
  db.transaction(() => {
    for (const r of rows) stmt.run({ ...r, createdAt: now });
  })();
}
