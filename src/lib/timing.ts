import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Time spent in the database for one request, for a Server-Timing header. The
 * MCP endpoint and the apply route run inside `timed`; db.ts adds each query's
 * duration to whichever request is running. Per request, never shared, so it
 * keeps the transport stateless.
 */
type Clock = { dbMs: number; queries: number; started: number };

const current = new AsyncLocalStorage<Clock>();

export function timed<T>(run: () => Promise<T>) {
  return current.run({ dbMs: 0, queries: 0, started: performance.now() }, run);
}

export function noteQuery(ms: number) {
  const c = current.getStore();
  if (!c) return;
  c.dbMs += ms;
  c.queries += 1;
}

/** `db;dur=12;desc="4 queries", total;dur=30`, for the request running now. */
export function serverTiming() {
  const c = current.getStore();
  if (!c) return null;
  const total = performance.now() - c.started;
  return `db;dur=${c.dbMs.toFixed(0)};desc="${c.queries} ${c.queries === 1 ? "query" : "queries"}", total;dur=${total.toFixed(0)}`;
}

/** The same response with a Server-Timing header added. */
export function withTiming(res: Response) {
  const t = serverTiming();
  if (!t) return res;
  const headers = new Headers(res.headers);
  headers.set("server-timing", t);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
