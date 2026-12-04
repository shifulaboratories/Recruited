import Link from "next/link";
import { redirect } from "next/navigation";
import { challengeToken, currentUser } from "@/lib/auth";
import { challengeOpen } from "@/lib/data/two-factor";
import { loginCodeAction } from "@/server/actions";
import { ActionForm } from "@/components/forms";
import { Lockup } from "@/components/brand";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

/** The second step of signing in, for someone with two-factor sign-in on. */
export default async function LoginCodePage() {
  if (await currentUser()) redirect("/jobs");
  const token = await challengeToken();
  if (!token || !(await challengeOpen(token))) redirect("/login");
  return (
    <main className="min-h-screen grid place-items-center px-4">
      <div className="w-full max-w-sm space-y-6 rise">
        <Lockup size={18} />
        <div className="card p-7" style={{ boxShadow: "var(--rt-shadow-raised)" }}>
          <h1 className="h-page text-[22px] mb-1">Enter your code</h1>
          <p className="text-rt-muted text-[13px] mb-5">Open your authenticator app and type the six digits it shows for Recruited. No phone? Type one of your recovery codes instead.</p>
          <ActionForm action={loginCodeAction} submit="Sign in">
            <label className="block space-y-1">
              <span className="text-rt-muted">Code</span>
              <input className="field font-mono tracking-widest" name="code" autoComplete="one-time-code" inputMode="text" autoFocus required maxLength={40} />
            </label>
          </ActionForm>
        </div>
        <p className="text-rt-faint text-xs">
          <Link href="/login" className="underline">Start again</Link>
        </p>
      </div>
    </main>
  );
}
