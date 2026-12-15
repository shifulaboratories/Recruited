/**
 * Pricing what an instance uses, for the health tab's estimate. Pure. The
 * rates are Railway's because railway.json deploys there and app.recruited.tools
 * runs there; on any other host the figure is a rough guide, and the health
 * tab says so.
 */

/** USD a month, from railway.com/pricing as of December 2026. */
export const RAILWAY_RATES = { memoryPerGb: 10, volumePerGb: 0.15 } as const;

const GB = 1e9;
const money = (n: number) => Math.round(n * 100) / 100;

/** An estimate of a month's cost from memory held around the clock and bytes stored. Pure. */
export function monthlyEstimate(input: { memoryBytes: number; storedBytes: number; awakeShare?: number }) {
  const awake = Math.min(Math.max(input.awakeShare ?? 1, 0), 1);
  const memory = (input.memoryBytes / GB) * RAILWAY_RATES.memoryPerGb * awake;
  const storage = (input.storedBytes / GB) * RAILWAY_RATES.volumePerGb;
  return { memory: money(memory), storage: money(storage), total: money(memory + storage) };
}
