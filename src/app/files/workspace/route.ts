import { currentFileUser } from "@/lib/auth";
import { UserError } from "@/lib/data/errors";
import { requireOwner, seatFor } from "@/lib/data/team";
import { exportWorkspace, importWorkspace } from "@/lib/data/transfer";

export const dynamic = "force-dynamic";

async function owner() {
  const user = await currentFileUser();
  if (!user) return null;
  const seat = await seatFor(user);
  requireOwner(seat);
  return seat;
}

/** The whole workspace with its files, as one JSON download: Settings, Advanced, Download a backup. */
export async function GET() {
  try {
    const seat = await owner();
    if (!seat) return new Response("Sign in to download this.", { status: 401 });
    const doc = await exportWorkspace(seat.userId, { withFiles: true });
    const day = doc.exportedAt.slice(0, 10);
    return new Response(JSON.stringify(doc), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="recruited-backup-${day}.json"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof UserError) return new Response(e.message, { status: 403 });
    throw e;
  }
}

/**
 * Restore a backup into this (empty) workspace. A route rather than a server
 * action because a backup with files is larger than an action takes. Same-origin
 * only: the browser says where the request came from, and it has to be here.
 */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) return Response.json({ error: "Restore from the app's own Settings page." }, { status: 403 });
  try {
    const seat = await owner();
    if (!seat) return Response.json({ error: "Sign in first." }, { status: 401 });
    const dryRun = new URL(request.url).searchParams.get("dry_run") === "1";
    let doc: unknown;
    try {
      doc = await request.json();
    } catch {
      return Response.json({ error: "That file isn't JSON." }, { status: 400 });
    }
    return Response.json(await importWorkspace(seat.userId, doc, { dryRun }));
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
