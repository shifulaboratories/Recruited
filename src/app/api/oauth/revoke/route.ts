import { revokeToken } from "@/lib/data/oauth";
import { corsHeaders } from "@/lib/mcp/handler";
import { readCapped } from "@/lib/body";

export const dynamic = "force-dynamic";

/** RFC 7009. Always 200: whether a token existed is nobody's business. */
export async function POST(request: Request) {
  const form = new URLSearchParams((await readCapped(request, 16_000)) ?? "");
  await revokeToken(form.get("token") ?? "");
  return new Response(null, { status: 200, headers: corsHeaders() });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}
