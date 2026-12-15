import Link from "next/link";
import { signInLinkUsable } from "@/lib/data/sign-in";
import { redeemSignInLinkAction } from "@/server/actions";
import { ActionForm } from "@/components/forms";
import { Lockup } from "@/components/brand";

export const metadata = { title: "Sign in", robots: { index: false } };
export const dynamic = "force-dynamic";

/** An emailed sign-in link lands here. The button spends it, so a mail scanner that opens the link doesn't. */
export default async function SignInLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await signInLinkUsable(token);
  return (
    <main className="min-h-screen grid place-items-center px-4">
      <div className="w-full max-w-sm space-y-6 rise">
        <Lockup size={18} />
        <div className="card p-7" style={{ boxShadow: "var(--rt-shadow-raised)" }}>
          {link ? (
            <>
              <h1 className="h-page text-[22px] mb-1">Sign in</h1>
              <p className="text-rt-muted text-[13px] mb-5">as {link.email}</p>
              <ActionForm action={redeemSignInLinkAction} submit="Sign in">
                <input type="hidden" name="token" value={token} />
              </ActionForm>
            </>
          ) : (
            <>
              <h1 className="h-page text-[22px] mb-1">This link has expired</h1>
              <p className="text-rt-muted text-[13px]">A sign-in link works once, for 20 minutes. Ask for a new one on the sign-in page.</p>
            </>
          )}
        </div>
        <p className="text-rt-faint text-xs">
          <Link href="/login" className="underline">Back to sign in</Link>
        </p>
      </div>
    </main>
  );
}
