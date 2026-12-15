/**
 * Runs once when the server starts: on an empty instance it prints the
 * one-time code /setup asks for, and it starts the background loop.
 *
 * The import sits inside the runtime check, not after an early return: Next
 * compiles this file for the edge runtime too, and only drops the import (and
 * the node:crypto under it) from that bundle when it's inside the branch.
 * Written the other way, `npm run dev` fails to compile every page.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { provisionOwner } = await import("@/lib/provision");
    await provisionOwner();
    // The background loop: the retention sweep, receipt retries, the error alert and pruning, each
    // when it's due by its own last run, checked every five minutes from a minute
    // after start. See src/lib/data/scheduled.ts. With "sleep when idle" on, a tick
    // with nothing happening does nothing, so the host can stop the instance (src/lib/idle.ts).
    const scheduled = await import("@/lib/data/scheduled");
    const tick = () => void scheduled.tick();
    setTimeout(tick, 60_000).unref();
    setInterval(tick, 5 * 60_000).unref();
  }
}

/**
 * A page or route that throws while it renders lands here, as well as on the
 * console: it goes into the same ErrorEvent table instance health reads, under
 * the digest the error page shows, so "Reference 1234" can be looked up.
 */
export async function onRequestError(err: unknown, request: { path: string }, context: { routePath: string; routeType: string }) {
  // Inside the branch, not after an early return, for the reason at the top of this file.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { recordError } = await import("@/lib/data/system");
    const digest = (err as { digest?: string } | null)?.digest;
    await recordError(`${digest ? `#${digest} ` : ""}${context.routeType} ${context.routePath}`, err, { quiet: true });
  }
}
