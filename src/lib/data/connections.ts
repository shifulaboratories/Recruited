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
  return (await db.connection.findFirst({ where: { userId }, orderBy: { createdAt: "asc" } })) ?? createConnection(userId);
}

/** Replace a connection's URL and return the new token, once. The old one stops working at once. */
export async function rotateConnection(userId: string, connectionId: string) {
  const c = await db.connection.findFirst({ where: { id: connectionId, userId } });
  if (!c) notFound("connection");
  const { token, data } = newToken();
  const updated = await db.connection.update({ where: { id: c.id }, data });
  return { ...updated, token };
}

/** Resolve a connection token to its user. Instance-level: the token is the credential. */
export async function userByConnectionToken(token: string) {
  const c = await db.connection.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  if (!c) return null;
  db.connection.update({ where: { id: c.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
  return { user: c.user, connection: c };
}

/** Whether this person's Claude has ever used one of their connections: the app's way of knowing it's connected. */
export async function isConnected(personId: string) {
  return (await db.connection.count({ where: { userId: personId, lastUsedAt: { not: null } } })) > 0;
}
