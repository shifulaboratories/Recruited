import { currentFileUser } from "@/lib/auth";
import { UserError } from "@/lib/data/errors";
import { requireFull, seatFor } from "@/lib/data/team";
import { toolCallsCsv } from "@/lib/data/activity";
import { TOOLS } from "@/lib/mcp/tools";

export const dynamic = "force-dynamic";

/** Recent from Claude as a CSV: every change a connected assistant made that the workspace still keeps. Owners and recruiters. */
export async function GET() {
  const user = await currentFileUser();
  if (!user) return new Response("Sign in to download this.", { status: 401 });
  try {
    const seat = await seatFor(user);
    requireFull(seat);
    const csv = await toolCallsCsv(seat.userId, new Map(TOOLS.map((t) => [t.name, t.title])));
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="recruited-claude-activity-${new Date().toISOString().slice(0, 10)}.csv"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof UserError) return new Response(e.message, { status: 403 });
    throw e;
  }
}
