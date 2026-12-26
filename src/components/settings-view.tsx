"use client";

import { useEffect, useState } from "react";
import { api, ErrorBanner, PageHeader, Spinner } from "./ui";

type Status = {
  sessionEmail: string | null;
  token:
    | { connected: false }
    | {
        connected: true;
        email: string;
        hasAccessToken: boolean;
        hasRefreshToken: boolean;
        expiresAt: number | null;
        expired: boolean;
        lastRefreshAt: number | null;
        lastError: string | null;
        scopes: string[];
        updatedAt: number;
      };
  live: { ok: boolean; error?: string; messagesTotal?: number | null };
  gemini: { model: string; configured: boolean };
  agentApi: { configured: boolean };
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-zinc-500">{label}</dt>
      <dd className="text-zinc-200">{children}</dd>
    </>
  );
}

function Dot({ ok }: { ok: boolean }) {
  return <span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${ok ? "bg-emerald-400" : "bg-red-400"}`} />;
}

const ts = (n: number | null) => (n ? new Date(n).toLocaleString() : "—");

export function SettingsView({ signOutAction }: { signOutAction: () => Promise<void> }) {
  const [s, setS] = useState<Status | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    api<Status>("/api/gmail/status").then(setS).catch(setError);
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Settings" />
      <div className="mx-auto w-full max-w-3xl flex-1 overflow-y-auto px-6 py-4">
        <ErrorBanner error={error} />
        {!s && !error && <Spinner />}
        {s && (
          <div className="flex flex-col gap-6">
            <section>
              <h2 className="mb-2 text-sm font-semibold text-zinc-300">Account</h2>
              <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-2 rounded-md border border-zinc-800 bg-zinc-900/50 p-4 text-sm">
                <Row label="Signed in as">{s.sessionEmail ?? "—"}</Row>
                <Row label="Gmail account">{s.token.connected ? s.token.email : "Not connected"}</Row>
                <Row label="Gmail API check">
                  <Dot ok={s.live.ok} />
                  {s.live.ok ? `OK · ${s.live.messagesTotal ?? "?"} messages` : s.live.error}
                </Row>
              </dl>
            </section>

            {s.token.connected && (
              <section>
                <h2 className="mb-2 text-sm font-semibold text-zinc-300">Token status (stored server-side in ./data/app.db)</h2>
                <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-2 rounded-md border border-zinc-800 bg-zinc-900/50 p-4 text-sm">
                  <Row label="Access token">
                    <Dot ok={s.token.hasAccessToken && !s.token.expired} />
                    {s.token.hasAccessToken ? (s.token.expired ? "Expired (refreshes on next use)" : "Valid") : "Missing"}
                  </Row>
                  <Row label="Expires">{ts(s.token.expiresAt)}</Row>
                  <Row label="Refresh token">
                    <Dot ok={s.token.hasRefreshToken} />
                    {s.token.hasRefreshToken ? "Stored" : "Missing — sign out and sign in again"}
                  </Row>
                  <Row label="Last refresh">{ts(s.token.lastRefreshAt)}</Row>
                  {s.token.lastError && (
                    <Row label="Last error">
                      <span className="text-red-300">{s.token.lastError}</span>
                    </Row>
                  )}
                  <Row label="Scopes">
                    <ul className="text-xs text-zinc-400">
                      {s.token.scopes.map((sc) => (
                        <li key={sc}>{sc}</li>
                      ))}
                    </ul>
                  </Row>
                </dl>
              </section>
            )}

            <section>
              <h2 className="mb-2 text-sm font-semibold text-zinc-300">Integrations</h2>
              <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-2 rounded-md border border-zinc-800 bg-zinc-900/50 p-4 text-sm">
                <Row label="Gemini">
                  <Dot ok={s.gemini.configured} />
                  {s.gemini.configured ? s.gemini.model : "GEMINI_API_KEY missing"}
                </Row>
                <Row label="Agent API">
                  <Dot ok={s.agentApi.configured} />
                  {s.agentApi.configured ? "AGENT_API_KEY set · /api/agent/*" : "AGENT_API_KEY missing (all agent calls return 401)"}
                </Row>
              </dl>
            </section>
          </div>
        )}
        <form action={signOutAction} className="mt-6">
          <button className="rounded-md px-3 py-1.5 text-sm text-zinc-400 ring-1 ring-inset ring-zinc-800 hover:bg-zinc-800 hover:text-white">
            Sign out (stored tokens are kept for the agent API)
          </button>
        </form>
      </div>
    </div>
  );
}
