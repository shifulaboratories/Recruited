import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { needsSetup } from "@/lib/data/users";
import { setupAction } from "@/server/actions";
import { ActionForm } from "@/components/forms";
import { Lockup } from "@/components/brand";
import { MAX_RETENTION_MONTHS } from "@/lib/privacy";

export const metadata = { title: "Set up Recruited" };
export const dynamic = "force-dynamic";

/** First run: the one screen an instance with nobody on it shows. Gone for good once someone completes it. */
export default async function SetupPage() {
  if (!(await needsSetup())) redirect("/login");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? (/^(localhost|127\.)/.test(host) ? "http" : "https");
  const guess = host ? `${proto}://${host}` : "";
  const dev = process.env.NODE_ENV === "development";
  return (
    <main className="min-h-screen grid place-items-center px-4 py-10">
      <div className="w-full max-w-lg space-y-6 rise">
        <Lockup size={18} />
        <div className="card p-7 space-y-5" style={{ boxShadow: "var(--rt-shadow-raised)" }}>
          <div className="space-y-1">
            <h1 className="h-page text-[22px]">Set up Recruited</h1>
            <p className="text-rt-muted text-[13px]">
              You&apos;re the first person here, so this makes your account and you become the owner. It takes a minute, and everything can be
              changed later in Settings.
            </p>
          </div>
          <ActionForm action={setupAction} submit="Create my account">
            {!dev && (
              <label className="block space-y-1">
                <span className="text-rt-muted">Setup code</span>
                <input className="field font-mono tracking-wider" name="code" placeholder="abcd-efgh" autoComplete="one-time-code" required />
                <span className="block text-[12.5px] text-rt-faint">
                  So nobody else can claim a new instance first, the server prints a code when it starts. On Railway it&apos;s in the service&apos;s
                  Deploy Logs; with Docker Compose, run <code>docker compose logs app | grep &quot;setup code&quot;</code>. It changes on every
                  restart, so use the newest one.
                </span>
              </label>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-rt-muted">Your name</span>
                <input className="field" name="name" autoComplete="name" required />
              </label>
              <label className="block space-y-1">
                <span className="text-rt-muted">Your email</span>
                <input className="field" name="email" type="email" autoComplete="email" required />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-rt-muted">Password, at least 10 characters</span>
              <input className="field" name="password" type="password" autoComplete="new-password" minLength={10} required />
            </label>
            <label className="block space-y-1">
              <span className="text-rt-muted">Company name, shown on every apply page</span>
              <input className="field" name="companyName" autoComplete="organization" required />
            </label>
            <label className="block space-y-1">
              <span className="text-rt-muted">Public address applicants will use</span>
              <input className="field" name="publicAddress" defaultValue={guess} placeholder="https://hire.yourcompany.com" />
              <span className="block text-[12.5px] text-rt-faint">
                Every link you send out starts with this. It&apos;s filled in with the address you&apos;re on now; change it if applicants will use another one.
              </span>
            </label>
            <label className="block space-y-1">
              <span className="text-rt-muted">Keep applicants&apos; data for (months after a role closes)</span>
              <input className="field w-32" name="retentionMonths" type="number" min={0} max={MAX_RETENTION_MONTHS} defaultValue={12} />
              <span className="block text-[12.5px] text-rt-faint">Every apply form tells applicants this. People you hire are kept. 0 keeps everything until you delete it.</span>
            </label>
            <label className="flex items-start gap-2">
              <input type="checkbox" name="sample" value="1" defaultChecked className="mt-1" />
              <span>
                Load a sample role to look around first{" "}
                <span className="text-[12.5px] text-rt-muted">(a made-up support job with six applicants; one button removes it)</span>
              </span>
            </label>
          </ActionForm>
        </div>
      </div>
    </main>
  );
}
