import { OAuthError, registerClient } from "@/lib/data/oauth";
import { corsHeaders } from "@/lib/mcp/handler";
import { json } from "@/lib/mcp/oauth-meta";
import { parseJson } from "@/lib/json";
import { readCapped } from "@/lib/body";
import { overLimit } from "@/lib/data/ratelimit";

export const dynamic = "force-dynamic";

/** Dynamic Client Registration (RFC 7591): JSON in, the new client_id out. */
export async function POST(request: Request) {
  // Registration is open by design (Claude registers on every new connection), so it's counted per address.
  if (await overLimit(request, "register", "dcr"))
    return json({ error: "invalid_client_metadata", error_description: "Too many registrations from this address in the last hour. Try again later." }, 429);
  let meta: Record<string, unknown>;
  try {
    meta = parseJson((await readCapped(request, 32_000)) ?? "") as Record<string, unknown>;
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
