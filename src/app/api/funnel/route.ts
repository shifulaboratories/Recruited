import { recordFunnel } from "@/lib/data/funnel";
import { overLimit } from "@/lib/data/ratelimit";
import { readCapped } from "@/lib/body";

export const dynamic = "force-dynamic";

/**
 * A public form's drop-off counts: { kind: "apply" | "screen", target: the
 * page's slug, events: ["open", "start", "q:<id>", ...] }, sent once or twice
 * a page view by navigator.sendBeacon. Anonymous by design (see funnel.ts):
 * nothing here is stored but a count. Always answers 204, so a page learns
 * nothing and never waits.
 */
export async function POST(request: Request) {
  try {
    const text = ((await readCapped(request, 32_000)) ?? "").slice(0, 8000);
    const raw = JSON.parse(text) as { kind?: unknown; target?: unknown; events?: unknown };
    const kind = raw.kind === "screen" ? "screen" : raw.kind === "apply" ? "apply" : null;
    const target = typeof raw.target === "string" ? raw.target : "";
    const events = Array.isArray(raw.events) ? raw.events.filter((e): e is string => typeof e === "string" && e.length <= 70) : [];
    if (kind && target && events.length && !(await overLimit(request, "funnel", target))) await recordFunnel(kind, target, events);
  } catch {
    // Malformed: ignored.
  }
  return new Response(null, { status: 204 });
}
