import { exchangeCode, OAuthError, refreshTokens } from "@/lib/data/oauth";
import { corsHeaders } from "@/lib/mcp/handler";
import { json } from "@/lib/mcp/oauth-meta";
import { recordError } from "@/lib/data/system";
import { readCapped } from "@/lib/body";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** client_secret_basic, or client_id (and client_secret) in the form. */
function clientCredentials(request: Request, form: URLSearchParams) {
  const m = /^Basic\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "");
  if (m) {
    const [id, ...rest] = Buffer.from(m[1], "base64").toString("utf8").split(":");
    return { clientId: decodeURIComponent(id), clientSecret: decodeURIComponent(rest.join(":")) };
  }
  return { clientId: form.get("client_id") ?? "", clientSecret: form.get("client_secret") ?? undefined };
}

/** The token endpoint. Form-encoded, as RFC 6749 says and Claude sends. */
export async function POST(request: Request) {
  const form = new URLSearchParams((await readCapped(request, 16_000)) ?? "");
  const { clientId, clientSecret } = clientCredentials(request, form);
  try {
    switch (form.get("grant_type")) {
      case "authorization_code":
        return json(await exchangeCode({ code: form.get("code") ?? "", verifier: form.get("code_verifier") ?? "", clientId, redirectUri: form.get("redirect_uri") ?? undefined, clientSecret }));
      case "refresh_token":
        return json(await refreshTokens({ refreshToken: form.get("refresh_token") ?? "", clientId, clientSecret }));
      default:
        return json({ error: "unsupported_grant_type", error_description: "Use authorization_code or refresh_token." }, 400);
    }
  } catch (e) {
    if (e instanceof OAuthError) return json(e.body, e.status, e.status === 401 ? { "WWW-Authenticate": "Basic" } : {});
    await recordError("oauth token", e);
    return json({ error: "server_error", error_description: "The token couldn't be issued. Try again." }, 500);
  }
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}
