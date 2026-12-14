import { baseUrlFromRequest } from "@/lib/auth";
import { corsHeaders } from "@/lib/mcp/handler";
import { authorizationServer, json } from "@/lib/mcp/oauth-meta";

export const dynamic = "force-dynamic";

/** RFC 8414. The instance is its own authorization server. */
export async function GET(request: Request) {
  return json(authorizationServer(await baseUrlFromRequest(request)));
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}
