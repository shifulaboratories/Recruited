import { OAuthError, registerClient } from "@/lib/data/oauth";
import { corsHeaders } from "@/lib/mcp/handler";
import { json } from "@/lib/mcp/oauth-meta";
import { parseJson } from "@/lib/json";

export const dynamic = "force-dynamic";

/** Dynamic Client Registration (RFC 7591): JSON in, the new client_id out. */
export async function POST(request: Request) {
  let meta: Record<string, unknown>;
  try {
    meta = parseJson(await request.text()) as Record<string, unknown>;
  } catch {
    return json({ error: "invalid_client_metadata", error_description: "Send the client's metadata as JSON." }, 400);
  }
  try {
    return json(await registerClient(meta ?? {}), 201);
  } catch (e) {
    if (e instanceof OAuthError) return json(e.body, e.status);
    throw e;
  }
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}
