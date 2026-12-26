"use client";

import { useSearchParams } from "next/navigation";

const MESSAGES: Record<string, string> = {
  AccountMismatch:
    "This dashboard is already linked to a different Google account. Sign in with that account, or delete ./data/app.db to start over.",
  MissingScopes: "Gmail permissions were not granted. Sign in again and allow all requested Gmail access.",
  AccessDenied: "Sign-in was denied.",
  Configuration: "Auth is misconfigured. Check AUTH_SECRET, AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET in .env.local.",
};

export function SignInError() {
  const error = useSearchParams().get("error");
  if (!error) return null;
  return (
    <div role="alert" className="mt-4 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-left text-xs text-red-200">
      {MESSAGES[error] ?? `Sign-in failed (${error}).`}
    </div>
  );
}
