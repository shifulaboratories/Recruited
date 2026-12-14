import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { checkAuthorize, OAuthError } from "@/lib/data/oauth";
import { seatFor } from "@/lib/data/team";
import { mustSetUp } from "@/lib/data/two-factor";
import { db } from "@/lib/db";
import { ROLE_LABEL } from "@/lib/team";
import { oauthAllowAction, oauthDenyAction } from "@/server/actions";
import { Lockup } from "@/components/brand";

export const metadata = { title: "Connect to Recruited", robots: { index: false } };
export const dynamic = "force-dynamic";

/**
 * The Allow screen. It says who is asking, where the answer goes (the
 * redirect address's host, as the MCP spec asks) and what the connection can
 * do: everything this person's role can, as them, until they remove it.
 */
export default async function ConsentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(raw)) if (typeof v === "string") qs.set(k, v);
  const person = await currentUser();
  if (!person) redirect(`/oauth/authorize?${qs}`);
  if (await mustSetUp(person)) redirect("/two-factor");
  let problem = "";
  let client = "";
  let host = "";
  try {
    const req = await checkAuthorize(qs);
    client = req.client.name || "An app";
    const u = new URL(req.redirectUri);
    host = u.host;
  } catch (e) {
    if (!(e instanceof OAuthError)) throw e;
    problem = e.description;
  }
  const seat = await seatFor(person);
  const workspace = seat.userId === person.id ? person : await db.user.findUnique({ where: { id: seat.userId } });
  const company = workspace?.companyName || workspace?.name || "your workspace";
  const loopback = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  return (
    <main className="min-h-screen grid place-items-center px-4 py-10">
      <div className="w-full max-w-md space-y-6 rise">
        <Lockup size={18} />
        <div className="card p-7 space-y-4" style={{ boxShadow: "var(--rt-shadow-raised)" }}>
          {problem ? (
            <>
              <h1 className="h-page text-[22px]">This app can&apos;t connect</h1>
              <p className="text-rt-muted text-[13px]">{problem}</p>
            </>
          ) : (
            <>
              <div>
                <h1 className="h-page text-[22px] mb-1">Connect {client} to Recruited?</h1>
                <p className="text-rt-muted text-[13px]">
                  It will work in {company} as you, {person.email}, with what a {ROLE_LABEL[seat.role].toLowerCase()} can do: read applicants, write
                  listings and forms, and move people along when you ask it to. It never sends an applicant anything you haven&apos;t approved.
                </p>
              </div>
              <p className="text-[12.5px] text-rt-faint">
                After you allow it, you go back to <span className="font-mono text-rt-foreground">{host}</span>.
                {loopback && " That's a program on this computer, such as Claude Code. Allow it only if you just started connecting one."} You can disconnect
                it at any time in Settings, Claude.
              </p>
              <div className="flex gap-2">
                <form action={oauthAllowAction}>
                  <input type="hidden" name="request" value={qs.toString()} />
                  <button className="btn btn-primary">Allow</button>
                </form>
                <form action={oauthDenyAction}>
                  <input type="hidden" name="request" value={qs.toString()} />
                  <button className="btn btn-quiet">Cancel</button>
                </form>
              </div>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
