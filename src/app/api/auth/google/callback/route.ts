import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { baseUrlFromRequest, completeSignIn } from "@/lib/auth";
import { accountFromGoogle, sameState, type GoogleFailure } from "@/lib/data/sign-in";

export const dynamic = "force-dynamic";

/** Google sends the browser back here with a code. Anything short of a matching account goes back to /login with a reason code, never the address. */
export async function GET(request: Request) {
  const base = await baseUrlFromRequest(request);
  const url = new URL(request.url);
  const jar = await cookies();
  const kept = jar.get("recruited_google_state")?.value ?? "";
  jar.delete({ name: "recruited_google_state", path: "/api/auth/google" });
  const back = (why: GoogleFailure) => NextResponse.redirect(`${base}/login?google=${why}`);
  if (url.searchParams.get("error")) return back("cancelled");
  if (!sameState(kept, url.searchParams.get("state") ?? "")) return back("state");
  const r = await accountFromGoogle(url.searchParams.get("code") ?? "", base);
  if ("failure" in r) return back(r.failure);
  return completeSignIn(r.user);
}
