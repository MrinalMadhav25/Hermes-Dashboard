import NextAuth from "next-auth";
import { authConfig, GOOGLE_SCOPES } from "./auth.config";
import { getAccount, saveAccountFromSignIn } from "./lib/db";

const REQUIRED_GMAIL_SCOPES = GOOGLE_SCOPES.filter((s) => s.includes("/auth/gmail."));

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  callbacks: {
    async signIn({ account, profile }) {
      if (account?.provider !== "google" || !account.access_token) return false;

      const email = profile?.email?.toLowerCase();
      if (!email || (profile as { email_verified?: boolean }).email_verified === false) return false;

      // Single-user app: the first Google account to sign in owns the dashboard.
      // To switch accounts, delete ./data/app.db.
      const existing = getAccount();
      if (existing && existing.email.toLowerCase() !== email) return "/signin?error=AccountMismatch";

      // Google lets users untick scopes on the consent screen; require the Gmail ones.
      const granted = new Set((account.scope ?? "").split(" "));
      if (!REQUIRED_GMAIL_SCOPES.every((s) => granted.has(s))) return "/signin?error=MissingScopes";

      saveAccountFromSignIn({
        email,
        accessToken: account.access_token,
        refreshToken: account.refresh_token ?? null,
        expiresAt: account.expires_at ? account.expires_at * 1000 : Date.now() + 3600_000,
        scope: account.scope ?? null,
      });
      return true;
    },
    // Keep tokens out of the session/JWT entirely: the session only carries name/email/picture.
    async jwt({ token }) {
      return token;
    },
  },
});
