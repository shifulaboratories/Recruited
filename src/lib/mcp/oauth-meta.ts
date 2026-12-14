import { corsHeaders } from "@/lib/mcp/handler";

/**
 * The discovery documents Claude reads before it signs in (RFC 9728 and RFC
 * 8414), and the 401 that points to them. The resource is <base>/api/mcp,
 * the address a person adds to Claude; the issuer is the instance itself.
 */

export const MCP_RESOURCE_PATH = "/api/mcp";

export function protectedResource(base: string) {
  return {
    resource: `${base}${MCP_RESOURCE_PATH}`,
    authorization_servers: [base],
    scopes_supported: ["recruited"],
    bearer_methods_supported: ["header"],
    resource_name: "Recruited",
    resource_documentation: "https://recruited.tools/docs/connect/",
  };
}

export function authorizationServer(base: string) {
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    revocation_endpoint: `${base}/api/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    revocation_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    scopes_supported: ["recruited", "offline_access"],
    client_id_metadata_document_supported: true,
  };
}

/** No or a stale token: the 401 that starts Claude's sign-in. */
export function bearerChallenge(base: string, error?: "invalid_token") {
  const parts = [`resource_metadata="${base}/.well-known/oauth-protected-resource"`, ...(error ? [`error="${error}"`] : [])];
  return new Response(JSON.stringify({ error: error ?? "unauthorized", error_description: "Sign in to Recruited to connect, or use your connection URL." }), {
    status: 401,
    headers: { "content-type": "application/json", "WWW-Authenticate": `Bearer ${parts.join(", ")}`, ...corsHeaders(), "Access-Control-Expose-Headers": "WWW-Authenticate" },
  });
}

export const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...corsHeaders(), ...extra } });
