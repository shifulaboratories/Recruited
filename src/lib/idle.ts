import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Sleeping when idle. A host that stops a quiet container and starts it on the
 * next request (Railway's Serverless, Fly's auto-stop, Cloud Run at zero) only
 * charges for the minutes it runs, but it decides "quiet" by outbound traffic,
 * and the background loop queries the database every five minutes, which
 * kept the app awake around the clock for nothing.
 *
 * When the owner turns on "sleep when idle" (a Setting, see
 * src/lib/data/settings.ts), the loop skips its tick once nothing but the loop
 * itself has touched the database for IDLE_AFTER_MS. Any request touches the
 * database (a session lookup at least), so a person or an applicant using the
 * app keeps the loop running; and a boot counts as activity, so a woken
 * instance runs whatever came due while it slept within a minute of waking.
 *
 * Process-level state, deliberately: it describes this process, not any
 * workspace or connection, and a second replica keeps its own. It sits on
 * globalThis because Next can load a module once for instrumentation and
 * again for routes, and both copies have to see the same clock. Pure apart
 * from that.
 */

export const IDLE_AFTER_MS = 4 * 60_000;

type State = { last: number; sleepWhenIdle: boolean | null; loop: AsyncLocalStorage<true> };
const g = globalThis as unknown as { __recruitedIdle?: State };
const state: State = (g.__recruitedIdle ??= { last: Date.now(), sleepWhenIdle: null, loop: new AsyncLocalStorage<true>() });

/** Called for every database query; the loop's own queries don't count. */
export function noteActivity(now = Date.now()) {
  if (state.loop.getStore()) return;
  state.last = now;
}

/** Run the loop's work without it counting as activity. */
export function asLoop<T>(run: () => Promise<T>) {
  return state.loop.run(true, run);
}

/** The setting as the loop last read it; null before the first read. */
export function rememberSleepWhenIdle(on: boolean) {
  state.sleepWhenIdle = on;
}

/**
 * Whether the loop should tick now. It always does unless the setting is
 * known to be on and nothing has happened for IDLE_AFTER_MS: then it stays
 * quiet, sends no packet, and the host can put the instance to sleep.
 */
export function shouldTick(s: { sleepWhenIdle: boolean | null; last: number }, now: number) {
  if (s.sleepWhenIdle !== true) return true;
  return now - s.last < IDLE_AFTER_MS;
}

export function loopShouldTick(now = Date.now()) {
  return shouldTick(state, now);
}

/** For the health tab: when something other than the loop last touched the database. */
export function lastActivity() {
  return new Date(state.last);
}
