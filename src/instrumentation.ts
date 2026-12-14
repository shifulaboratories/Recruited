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
    // after start. See src/lib/data/scheduled.ts.
    const { runDue } = await import("@/lib/data/scheduled");
    const tick = () => void runDue();
    setTimeout(tick, 60_000).unref();
    setInterval(tick, 5 * 60_000).unref();
  }
}
