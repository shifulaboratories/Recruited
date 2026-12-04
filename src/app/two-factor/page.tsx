import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { mustSetUp, pendingTwoFactor } from "@/lib/data/two-factor";
import { beginTwoFactorAction, logout } from "@/server/actions";
import { TwoFactorConfirm } from "@/components/two-factor";
import { Lockup } from "@/components/brand";

export const metadata = { title: "Set up two-factor sign-in" };
export const dynamic = "force-dynamic";

/** Where someone lands when their workspace requires two-factor sign-in and they haven't set it up. */
export default async function TwoFactorPage() {
  const person = await requireUser();
  if (!(await mustSetUp(person))) redirect("/jobs");
  const pending = await pendingTwoFactor(person.id);
  return (
    <main className="min-h-screen grid place-items-center px-4 py-10">
      <div className="w-full max-w-md space-y-6 rise">
        <Lockup size={18} />
        <div className="card p-7 space-y-4" style={{ boxShadow: "var(--rt-shadow-raised)" }}>
          <div>
            <h1 className="h-page text-[22px] mb-1">Set up two-factor sign-in</h1>
            <p className="text-rt-muted text-[13px]">
              Your workspace asks everyone to sign in with a password and a code from an authenticator app. It takes a minute, and you need your phone.
            </p>
          </div>
          {pending ? (
            <TwoFactorConfirm secret={pending.secret} uri={pending.uri} next="/jobs" />
          ) : (
            <form action={beginTwoFactorAction}>
              <button className="btn btn-primary">Start</button>
            </form>
          )}
        </div>
        <form action={logout}>
          <button className="text-rt-faint text-xs underline">Sign out</button>
        </form>
      </div>
    </main>
  );
}
