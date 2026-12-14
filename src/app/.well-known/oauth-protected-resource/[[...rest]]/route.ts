import { baseUrlFromRequest } from "@/lib/auth";
import { corsHeaders } from "@/lib/mcp/handler";
import { json, protectedResource } from "@/lib/mcp/oauth-meta";

export const dynamic = "force-dynamic";

/** RFC 9728, at the root and at /.well-known/oauth-protected-resource/api/mcp, where clients also look. */
export async function GET(request: Request) {
  return json(protectedResource(await baseUrlFromRequest(request)));
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}
