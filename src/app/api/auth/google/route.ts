import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { baseUrlFromRequest } from "@/lib/auth";
import { googleAuthUrl } from "@/lib/data/sign-in";

export const dynamic = "force-dynamic";

/** Start a Google sign-in: a random state in a short cookie, then off to Google. */
export async function GET(request: Request) {
  const base = await baseUrlFromRequest(request);
  const state = randomBytes(24).toString("base64url");
  const url = await googleAuthUrl(base, state);
  if (!url) return NextResponse.redirect(`${base}/login?google=off`);
  (await cookies()).set("recruited_google_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/auth/google",
    maxAge: 600,
  });
  return NextResponse.redirect(url);
}
