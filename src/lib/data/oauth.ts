import { createHash, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { hashToken, secret } from "@/lib/ids";
import { isLocalName, publicRequest } from "@/lib/public-net";

/**
 * OAuth for the MCP server, so Claude connects with one click: the person
 * presses Add, signs in to Recruited if they aren't already, presses Allow,
 * and Claude holds a token that acts as them. It follows what Claude's client
 * asks of a server (claude.com/docs/connectors/building/authentication):
 * authorization code with S256 PKCE, Dynamic Client Registration and Client ID
 * Metadata Documents, rotating refresh tokens, invalid_grant when one is spent.
 *
 * Instance-level, like connections.ts: a client is a name and its redirect
 * addresses, not anyone's content, and a code or token is the credential that
 * names its person. What a token reaches is decided exactly as for a pasted
 * connection URL, because a signed-in connection IS a Connection row: the
 * person's own, listed and removable in Settings, resolved on every request.
 * The pasted URL stays for self-hosters whose instance Claude can't reach and
 * for clients without OAuth.
 */

export const ACCESS_SECONDS = 60 * 60;
const REFRESH_DAYS = 60;
const CODE_MINUTES = 5;
const DAY = 86400_000;

export class OAuthError extends Error {
  constructor(
    readonly error: "invalid_request" | "invalid_client" | "invalid_grant" | "unauthorized_client" | "unsupported_grant_type" | "invalid_redirect_uri" | "invalid_client_metadata" | "access_denied" | "unsupported_response_type" | "invalid_scope",
    readonly description: string,
    readonly status = 400,
  ) {
    super(description);
  }
  get body() {
    return { error: this.error, error_description: this.description };
  }
}

export type OAuthClientInfo = { clientId: string; name: string; redirectUris: string[]; secretHash: string | null };

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** https anywhere, or http on this machine's loopback (Claude Code and other native clients). */
function redirectShapeOk(uri: string) {
  try {
    const u = new URL(uri);
    if (u.hash) return false;
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && LOOPBACK.has(u.hostname);
  } catch {
    return false;
  }
}

/**
 * Exact match, except that a loopback address matches on any port (RFC 8252
 * 7.3): a native client picks a free port each time.
 */
export function redirectAllowed(registered: string[], given: string) {
  if (registered.includes(given)) return true;
  let g: URL;
  try {
    g = new URL(given);
  } catch {
    return false;
  }
  if (g.protocol !== "http:" || !LOOPBACK.has(g.hostname)) return false;
  return registered.some((r) => {
    try {
      const u = new URL(r);
      return u.protocol === "http:" && u.hostname === g.hostname && u.pathname === g.pathname && u.search === g.search;
    } catch {
      return false;
    }
  });
}

/** Dynamic Client Registration (RFC 7591). Public unless the client asks to authenticate. */
export async function registerClient(meta: Record<string, unknown>) {
  const uris = Array.isArray(meta.redirect_uris) ? meta.redirect_uris.filter((u): u is string => typeof u === "string") : [];
  if (!uris.length || uris.length > 10) throw new OAuthError("invalid_redirect_uri", "Give between one and ten redirect_uris.");
  const bad = uris.find((u) => !redirectShapeOk(u) || u.length > 500);
  if (bad) throw new OAuthError("invalid_redirect_uri", `${bad.slice(0, 100)} isn't an https address or a loopback http address.`);
  const method = typeof meta.token_endpoint_auth_method === "string" ? meta.token_endpoint_auth_method : "client_secret_basic";
  if (!["none", "client_secret_basic", "client_secret_post"].includes(method))
    throw new OAuthError("invalid_client_metadata", "token_endpoint_auth_method must be none, client_secret_basic or client_secret_post.");
  const grants = Array.isArray(meta.grant_types) ? meta.grant_types : ["authorization_code"];
  if (grants.some((g) => g !== "authorization_code" && g !== "refresh_token"))
    throw new OAuthError("invalid_client_metadata", "Only authorization_code and refresh_token grants are offered.");
  const name = (typeof meta.client_name === "string" ? meta.client_name : "").trim().slice(0, 80);
  // Claude registers afresh on every new connection, and registration is open
  // by design, so a client nobody connected with within a day is cleared away.
  const used = (await db.connection.findMany({ where: { clientId: { not: null } }, distinct: ["clientId"], select: { clientId: true } })).map((c) => c.clientId!);
  await db.oAuthClient.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - DAY) }, clientId: { notIn: used } } });
  const clientId = secret("rcc");
  const clientSecret = method === "none" ? null : secret("rcs");
  const c = await db.oAuthClient.create({ data: { clientId, name, redirectUris: uris, secretHash: clientSecret ? hashToken(clientSecret) : null } });
  return {
    client_id: c.clientId,
    ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
    client_id_issued_at: Math.floor(c.createdAt.getTime() / 1000),
    client_name: c.name || undefined,
    redirect_uris: c.redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: method,
  };
}

/**
 * A Client ID Metadata Document: the client_id is an https URL that serves the
 * client's own description. Fetched each time it's needed, briefly, and only
 * from a named public host, never an address literal or this machine.
 */
async function metadataDocument(url: string): Promise<OAuthClientInfo> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new OAuthError("invalid_client", "That client_id isn't a valid address.", 401);
  }
  if (u.protocol !== "https:" || u.hash || u.username || u.password || LOOPBACK.has(u.hostname) || /^[\d.]+$/.test(u.hostname) || u.hostname.includes(":") || !u.hostname.includes(".") || isLocalName(u.hostname))
    throw new OAuthError("invalid_client", "A client_id URL must be https on a named public host.", 401);
  let doc: Record<string, unknown>;
  try {
    // Anyone can name a client_id without signing in, so the fetch goes only to a public
    // address, checked as the connection opens, and follows no redirect.
    const r = await publicRequest(url, { headers: { accept: "application/json" }, timeoutMs: 5000, maxBytes: 32_000 });
    if (r.status !== 200) throw new Error(String(r.status));
    doc = JSON.parse(r.text);
  } catch {
    throw new OAuthError("invalid_client", "Couldn't read the client's metadata document.", 401);
  }
  if (doc.client_id !== url) throw new OAuthError("invalid_client", "The metadata document names a different client_id.", 401);
  const uris = Array.isArray(doc.redirect_uris) ? doc.redirect_uris.filter((x): x is string => typeof x === "string" && redirectShapeOk(x)) : [];
  if (!uris.length) throw new OAuthError("invalid_client", "The metadata document lists no usable redirect_uris.", 401);
  const name = typeof doc.client_name === "string" ? doc.client_name.trim().slice(0, 80) : "";
  return { clientId: url, name: name || u.hostname, redirectUris: uris, secretHash: null };
}

export async function resolveClient(clientId: string): Promise<OAuthClientInfo> {
  if (!clientId) throw new OAuthError("invalid_request", "client_id is missing.");
  if (clientId.startsWith("https://")) return metadataDocument(clientId);
  const c = await db.oAuthClient.findUnique({ where: { clientId } });
  if (!c) throw new OAuthError("invalid_client", "This client isn't registered here. Remove the connector and add it again.", 401);
  return { clientId: c.clientId, name: c.name, redirectUris: c.redirectUris, secretHash: c.secretHash };
}

export type AuthorizeRequest = { client: OAuthClientInfo; redirectUri: string; state: string; codeChallenge: string };

/**
 * Check an authorization request. A bad client or redirect address is shown
 * to the person (`redirectable: false`) rather than bounced to an address
 * nobody vouched for; anything else goes back to the client as an error.
 */
export async function checkAuthorize(params: URLSearchParams): Promise<AuthorizeRequest> {
  const client = await resolveClient(params.get("client_id") ?? "");
  const redirectUri = params.get("redirect_uri") ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : "");
  if (!redirectAllowed(client.redirectUris, redirectUri)) throw new OAuthError("invalid_redirect_uri", "That redirect address isn't one this client registered.");
  const req = { client, redirectUri, state: params.get("state") ?? "", codeChallenge: params.get("code_challenge") ?? "" };
  if (params.get("response_type") !== "code") throw Object.assign(new OAuthError("unsupported_response_type", "Only response_type=code is offered."), { request: req });
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(req.codeChallenge) || (params.get("code_challenge_method") ?? "plain") !== "S256")
    throw Object.assign(new OAuthError("invalid_request", "PKCE with code_challenge_method=S256 is required."), { request: req });
  return req;
}

/** Where the person goes after Allow or Cancel. */
export function redirectBack(req: Pick<AuthorizeRequest, "redirectUri" | "state">, params: Record<string, string>) {
  const u = new URL(req.redirectUri);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  if (req.state) u.searchParams.set("state", req.state);
  return u.toString();
}

/** The person pressed Allow: a one-time code for the client to exchange. */
export async function createCode(personId: string, req: AuthorizeRequest) {
  const code = secret("rca");
  await db.oAuthCode.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  await db.oAuthCode.create({
    data: { codeHash: hashToken(code), clientId: req.client.clientId, personId, redirectUri: req.redirectUri, codeChallenge: req.codeChallenge, expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000) },
  });
  return code;
}

function sameHash(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** A confidential client must prove its secret; a public one must not claim one it wasn't given. */
async function authenticateClient(clientId: string, clientSecret: string | undefined) {
  const client = await resolveClient(clientId);
  if (client.secretHash) {
    if (!clientSecret || !sameHash(hashToken(clientSecret), client.secretHash)) throw new OAuthError("invalid_client", "The client secret is wrong.", 401);
  }
  return client;
}

function issue() {
  const access = secret("rco");
  const refresh = secret("rcr");
  const now = Date.now();
  return {
    access,
    refresh,
    data: {
      tokenHash: hashToken(access),
      hint: access.slice(-4),
      expiresAt: new Date(now + ACCESS_SECONDS * 1000),
      refreshHash: hashToken(refresh),
      refreshExpiresAt: new Date(now + REFRESH_DAYS * DAY),
    },
  };
}

const tokenResponse = (t: { access: string; refresh: string }) => ({
  access_token: t.access,
  token_type: "Bearer",
  expires_in: ACCESS_SECONDS,
  refresh_token: t.refresh,
  scope: "recruited",
});

/** authorization_code: check the code, its client, address and PKCE verifier, then make the connection. */
export async function exchangeCode(input: { code: string; verifier: string; clientId: string; redirectUri?: string; clientSecret?: string }) {
  const client = await authenticateClient(input.clientId, input.clientSecret);
  // Spent on first use, whatever happens next, so a stolen code can't be replayed.
  const row = await db.oAuthCode.findUnique({ where: { codeHash: hashToken(input.code || "-") } });
  if (row) await db.oAuthCode.delete({ where: { id: row.id } }).catch(() => {});
  if (!row || row.expiresAt.getTime() < Date.now() || row.clientId !== client.clientId) throw new OAuthError("invalid_grant", "That code is wrong, spent or expired. Connect again.");
  if (input.redirectUri && input.redirectUri !== row.redirectUri) throw new OAuthError("invalid_grant", "redirect_uri doesn't match the one the code was made for.");
  const challenge = createHash("sha256").update(input.verifier || "").digest("base64url");
  if (!input.verifier || !sameHash(challenge, row.codeChallenge)) throw new OAuthError("invalid_grant", "The PKCE code_verifier doesn't match.");
  const t = issue();
  await db.connection.create({ data: { userId: row.personId, name: client.name || "Claude", clientId: client.clientId, ...t.data } });
  return tokenResponse(t);
}

/** refresh_token: both tokens are replaced, so the old refresh token stops working at once. */
export async function refreshTokens(input: { refreshToken: string; clientId: string; clientSecret?: string }) {
  const client = await authenticateClient(input.clientId, input.clientSecret);
  const c = await db.connection.findUnique({ where: { refreshHash: hashToken(input.refreshToken || "-") } });
  if (!c || c.clientId !== client.clientId || !c.refreshExpiresAt || c.refreshExpiresAt.getTime() < Date.now())
    throw new OAuthError("invalid_grant", "That refresh token is spent, expired or disconnected. Connect again.");
  const t = issue();
  // Conditional on the old hash, so two refreshes racing with one token can't both win.
  const done = await db.connection.updateMany({ where: { id: c.id, refreshHash: c.refreshHash }, data: t.data });
  if (!done.count) throw new OAuthError("invalid_grant", "That refresh token was just used. Connect again.");
  return tokenResponse(t);
}

/** RFC 7009: revoking either token ends the connection. Unknown tokens are not an error. */
export async function revokeToken(token: string) {
  const h = hashToken(token || "-");
  await db.connection.deleteMany({ where: { clientId: { not: null }, OR: [{ tokenHash: h }, { refreshHash: h }] } });
}
