import { Suspense } from "react";
import { signInWithGoogle } from "../actions";
import { SignInError } from "./signin-error";

export default function SignInPage() {
  return (
    <div className="flex h-dvh items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-xl border border-zinc-800 bg-zinc-900 p-8 text-center">
        <div className="mb-2 text-3xl">🪽</div>
        <h1 className="text-xl font-semibold text-white">Hermes Dashboard</h1>
        <p className="mt-1 text-sm text-zinc-400">Your local Gmail dashboard</p>
        <Suspense>
          <SignInError />
        </Suspense>
        <form action={signInWithGoogle} className="mt-6">
          <button className="w-full rounded-md bg-white px-4 py-2 text-sm font-medium text-zinc-900 hover:bg-zinc-200">
            Sign in with Google
          </button>
        </form>
        <p className="mt-4 text-xs text-zinc-500">
          Grants read, modify and compose access to Gmail. Tokens are stored only in ./data/app.db on this machine.
        </p>
      </div>
    </div>
  );
}
