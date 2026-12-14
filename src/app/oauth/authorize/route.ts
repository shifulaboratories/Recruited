import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { baseUrlFromRequest, currentUser, NEXT_COOKIE } from "@/lib/auth";
import { checkAuthorize, OAuthError, redirectBack, type AuthorizeRequest } from "@/lib/data/oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Where Claude sends the person to connect. Checks the request, then shows the
 * Allow screen, signing them in first if needed: the path rides in a cookie
 * through whichever sign-in they use and brings them back here.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  try {
    await checkAuthorize(url.searchParams);
  } catch (e) {
    if (!(e instanceof OAuthError)) throw e;
    const req = (e as OAuthError & { request?: AuthorizeRequest }).request;
    // A client or address we can't vouch for is told to the person, not followed.
    if (!req) return new Response(`Recruited can't connect this app: ${e.description}`, { status: 400, headers: { "content-type": "text/plain; charset=utf-8" } });
    return NextResponse.redirect(redirectBack(req, { error: e.error, error_description: e.description }));
  }
  const here = `/oauth/authorize${url.search}`;
  if (!(await currentUser())) {
    (await cookies()).set(NEXT_COOKIE, here, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 15 * 60 });
    return NextResponse.redirect(`${await baseUrlFromRequest(request)}/login`, 303);
  }
  return NextResponse.redirect(`${await baseUrlFromRequest(request)}/oauth/consent${url.search}`, 303);
}
