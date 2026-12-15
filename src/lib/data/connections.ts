import { db } from "@/lib/db";
import { notFound } from "@/lib/data/errors";
import { hashToken, secret } from "@/lib/ids";

/**
 * MCP connections. The token sits in the URL path (/api/mcp/<token>) so the
 * whole connection is one copy-paste, as in Hired, and resolves to exactly
 * one user. Only the token's SHA-256 is stored, so the URL is shown once,
 * when it's made: the functions that make one return it as `token`, and
 * nothing else can read it back. Lose it and you make a new one.
 */

export function mcpPath(token: string) {
  return `/api/mcp/${token}`;
}

export async function listConnections(userId: string) {
  return db.connection.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });
}

/** The connections a client made by signing in (OAuth), newest first, for Settings to list and remove. */
export async function listSignedInConnections(userId: string) {
  return db.connection.findMany({
    where: { userId, clientId: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, createdAt: true, lastUsedAt: true, refreshExpiresAt: true },
  });
}

/** Remove one of this person's connections. Its client is signed out at once and must connect again. */
export async function deleteConnection(userId: string, connectionId: string) {
  const done = await db.connection.deleteMany({ where: { id: connectionId, userId } });
  if (!done.count) notFound("connection");
}

function newToken() {
  const token = secret("rct");
  return { token, data: { tokenHash: hashToken(token), hint: token.slice(-4) } };
}

/** A new connection. The returned `token` is the only time it can be read. */
export async function createConnection(userId: string, name = "Claude") {
  const { token, data } = newToken();
  const c = await db.connection.create({ data: { userId, name: name.trim() || "Claude", ...data } });
  return { ...c, token };
}

/**
 * The first connection, made on demand so Settings always has one. `token` is
 * set only when it was made just now; otherwise the URL can't be shown again.
 */
export async function primaryConnection(userId: string): Promise<{ id: string; hint: string; lastUsedAt: Date | null; token?: string }> {
  return (await db.connection.findFirst({ where: { userId, clientId: null, name: { not: EXTENSION_CONNECTION } }, orderBy: { createdAt: "asc" } })) ?? createConnection(userId);
}

/** Replace a connection's URL and return the new token, once. The old one stops working at once. */
export async function rotateConnection(userId: string, connectionId: string) {
  // Only a URL can be remade; a signed-in connection is removed and made again by connecting.
  const c = await db.connection.findFirst({ where: { id: connectionId, userId, clientId: null } });
  if (!c) notFound("connection");
  const { token, data } = newToken();
  const updated = await db.connection.update({ where: { id: c.id }, data });
  return { ...updated, token };
}

/**
 * Resolve a connection token to its user. Instance-level: the token is the
 * credential. A signed-in (OAuth) access token works only until it expires and
 * only as a bearer header, never in a URL path, so `inPath` refuses one.
 */
export async function userByConnectionToken(token: string, opts: { inPath?: boolean } = {}) {
  const c = await db.connection.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  if (!c) return null;
  if (c.clientId && (opts.inPath || !c.expiresAt || c.expiresAt.getTime() < Date.now())) return null;
  db.connection.update({ where: { id: c.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
  return { user: c.user, connection: c };
}

/** Whether this person's Claude has ever used one of their connections: the app's way of knowing it's connected. */
export async function isConnected(personId: string) {
  return (await db.connection.count({ where: { userId: personId, lastUsedAt: { not: null } } })) > 0;
}

/** The name the browser extension's connection goes by, so Settings can find and replace it. */
export const EXTENSION_CONNECTION = "Browser extension";

/**
 * A link for the browser extension: a connection of this person's own, acting with
 * their role, named so it can be told apart from Claude's. Making one removes the
 * last, so each person has at most one and an old copy stops working.
 */
export async function extensionConnection(userId: string) {
  await db.connection.deleteMany({ where: { userId, name: EXTENSION_CONNECTION, clientId: null } });
  return createConnection(userId, EXTENSION_CONNECTION);
}
