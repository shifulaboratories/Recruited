import Link from "next/link";
import { redirect } from "next/navigation";
import { afterSignInPath, currentUser } from "@/lib/auth";
import { emailSignInLink, login } from "@/server/actions";
import { googleKeys, GOOGLE_FAILURES, type GoogleFailure } from "@/lib/data/sign-in";
import { systemMailOn } from "@/lib/data/system-mail";
import { needsSetup } from "@/lib/data/users";
import { ActionForm } from "@/components/forms";
import { Lockup } from "@/components/brand";

export const metadata = { title: "Sign in" };
// Asks the database whether setup is done, so it can never be prerendered at build time, when there may be no database.
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ google?: string }> }) {
  if (await needsSetup()) redirect("/setup");
  if (await currentUser()) redirect(await afterSignInPath());
  const { google } = await searchParams;
  const googleError = google && google in GOOGLE_FAILURES ? GOOGLE_FAILURES[google as GoogleFailure] : null;
  const [googleOn, mailOn] = await Promise.all([googleKeys().then(Boolean), systemMailOn()]);
  return (
    <main className="relative min-h-screen grid place-items-center px-4 overflow-hidden">
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10"
        style={{
          background:
            "radial-gradient(60% 50% at 30% 20%, color-mix(in oklch, var(--rt-primary) 12%, transparent), transparent 70%), radial-gradient(50% 40% at 80% 80%, color-mix(in oklch, var(--rt-ai) 9%, transparent), transparent 70%)",
        }}
      />
      <div className="w-full max-w-sm space-y-6 rise">
        <Lockup size={18} />
        <div className="card p-7" style={{ boxShadow: "var(--rt-shadow-raised)" }}>
          <h1 className="h-page text-[22px] mb-1">Welcome back</h1>
          <p className="text-rt-muted text-[13px] mb-5">Sign in to see who applied.</p>
          {googleError && (
            <p role="alert" className="text-[13px] mb-4 text-rt-destructive">
              {googleError}
            </p>
          )}
          {googleOn && (
            <>
              {/* A plain link: the route sets the state cookie and hands the browser to Google. */}
              <a href="/api/auth/google" className="btn w-full justify-center mb-4">
                Continue with Google
              </a>
              <p className="text-rt-faint text-[12px] text-center mb-4">or with your password</p>
            </>
          )}
          <ActionForm action={login} submit="Sign in">
            <label className="block space-y-1">
              <span className="text-rt-muted">Email</span>
              <input className="field" name="email" type="text" autoComplete="username" required />
            </label>
            <label className="block space-y-1">
              <span className="text-rt-muted">Password</span>
              <input className="field" name="password" type="password" autoComplete="current-password" required />
            </label>
          </ActionForm>
        </div>
        {mailOn && (
          <details className="card p-5">
            <summary className="cursor-pointer text-[13px]">Email me a sign-in link instead</summary>
            <ActionForm action={emailSignInLink} submit="Send the link" className="mt-3">
              <label className="block space-y-1">
                <span className="text-rt-muted">Email</span>
                <input className="field" name="email" type="email" autoComplete="username" required />
              </label>
            </ActionForm>
          </details>
        )}
        <p className="text-rt-faint text-xs">
          <Link href="/login/forgot" className="underline">Forgot your password?</Link>
        </p>
      </div>
    </main>
  );
}
