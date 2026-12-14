import { corsHeaders, handleMcpPost } from "@/lib/mcp/handler";
import { bearerChallenge } from "@/lib/mcp/oauth-meta";
import { userByConnectionToken } from "@/lib/data/connections";
import { baseUrlFromRequest } from "@/lib/auth";
import { timed, withTiming } from "@/lib/timing";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The one-click address: https://<your-app>/api/mcp, with the token in an
 * Authorization header. Claude gets that token by signing in over OAuth
 * (src/lib/data/oauth.ts); a connection URL's token works here too, for
 * clients that send a fixed bearer header. No token, or an expired one,
 * answers 401 with the pointer that starts sign-in.
 */
async function resolve(request: Request) {
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "");
  return m ? userByConnectionToken(m[1]) : null;
}

export async function POST(request: Request) {
  return timed(async () => {
    const base = await baseUrlFromRequest(request);
    const found = await resolve(request);
    if (!found) return bearerChallenge(base, request.headers.has("authorization") ? "invalid_token" : undefined);
    return withTiming(await handleMcpPost(request, found.user, base));
  });
}

export async function GET(request: Request) {
  if (!(await resolve(request))) return bearerChallenge(await baseUrlFromRequest(request));
  return new Response(null, { status: 405, headers: { Allow: "POST", ...corsHeaders() } });
}

export async function DELETE() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}
