import "server-only";
import { google, type gmail_v1 } from "googleapis";
import { getAccount, saveRefreshedToken, saveTokenError } from "./db";

/** Thrown when there is no usable Google token; the fix is to sign in again. */
export class GmailAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GmailAuthError";
  }
}

// Refresh this long before the token actually expires.
const EXPIRY_SKEW_MS = 60_000;

let inflightRefresh: Promise<{ accessToken: string; expiresAt: number }> | null = null;

async function refreshAccessToken(refreshToken: string) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.AUTH_GOOGLE_ID ?? "",
      client_secret: process.env.AUTH_GOOGLE_SECRET ?? "",
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
    cache: "no-store",
  });

  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !data.access_token) {
    const reason = data.error_description || data.error || `HTTP ${res.status}`;
    const msg =
      data.error === "invalid_grant"
        ? `Google refresh token is no longer valid (${reason}). Sign in again at http://localhost:3000/signin.`
        : `Failed to refresh Google access token: ${reason}`;
    saveTokenError(msg);
    throw new GmailAuthError(msg);
  }

  const expiresAt = Date.now() + (data.expires_in ?? 3600) * 1000;
  saveRefreshedToken({
    accessToken: data.access_token,
    expiresAt,
    refreshToken: data.refresh_token ?? null, // Google rarely rotates it, but keep it if it does.
  });
  return { accessToken: data.access_token, expiresAt };
}

/** Returns a valid access token, refreshing (once, deduplicated) if needed. */
async function getValidAccessToken() {
  const acct = getAccount();
  if (!acct) {
    throw new GmailAuthError("No Google account connected. Sign in at http://localhost:3000/signin.");
  }
  if (acct.access_token && acct.expires_at && acct.expires_at - Date.now() > EXPIRY_SKEW_MS) {
    return { account: acct, accessToken: acct.access_token, expiresAt: acct.expires_at };
  }
  if (!acct.refresh_token) {
    throw new GmailAuthError(
      "Access token expired and no refresh token is stored. Sign in again at http://localhost:3000/signin.",
    );
  }
  if (!inflightRefresh) {
    inflightRefresh = refreshAccessToken(acct.refresh_token).finally(() => {
      inflightRefresh = null;
    });
  }
  const { accessToken, expiresAt } = await inflightRefresh;
  return { account: acct, accessToken, expiresAt };
}

/**
 * The one entry point for Gmail access. Works without a browser session (agent
 * API) because tokens live in SQLite, and refreshes them automatically.
 */
export async function getGmailClient(): Promise<{ gmail: gmail_v1.Gmail; email: string }> {
  const { account, accessToken, expiresAt } = await getValidAccessToken();

  const oauth2 = new google.auth.OAuth2(process.env.AUTH_GOOGLE_ID, process.env.AUTH_GOOGLE_SECRET);
  oauth2.setCredentials({
    access_token: accessToken,
    refresh_token: account.refresh_token ?? undefined,
    expiry_date: expiresAt,
  });
  // If googleapis refreshes on its own (e.g. a long-running call), persist it.
  oauth2.on("tokens", (t) => {
    if (t.access_token) {
      saveRefreshedToken({
        accessToken: t.access_token,
        expiresAt: t.expiry_date ?? Date.now() + 3600_000,
        refreshToken: t.refresh_token ?? null,
      });
    }
  });

  return { gmail: google.gmail({ version: "v1", auth: oauth2 }), email: account.email };
}

/** Non-secret view of token state for the Settings page. */
export function getTokenStatus() {
  const acct = getAccount();
  if (!acct) return { connected: false as const };
  return {
    connected: true as const,
    email: acct.email,
    hasAccessToken: Boolean(acct.access_token),
    hasRefreshToken: Boolean(acct.refresh_token),
    expiresAt: acct.expires_at,
    expired: !acct.expires_at || acct.expires_at <= Date.now(),
    lastRefreshAt: acct.last_refresh_at,
    lastError: acct.last_error,
    scopes: acct.scope ? acct.scope.split(" ") : [],
    updatedAt: acct.updated_at,
  };
}
