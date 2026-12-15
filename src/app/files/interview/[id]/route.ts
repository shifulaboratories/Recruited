import { currentFileUser } from "@/lib/auth";
import { interviewCalendar } from "@/lib/data/interviews";
import { UserError } from "@/lib/data/errors";
import { reach, seatFor } from "@/lib/data/team";

export const dynamic = "force-dynamic";

/**
 * One interview as a calendar file, for anyone on the team who reaches it: an
 * interviewer adds the time to their own calendar without Recruited touching it.
 */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentFileUser();
  if (!user) return new Response("Sign in to download this.", { status: 401 });
  const id = (await params).id;
  try {
    const seat = await seatFor(user);
    await reach(seat, { interviewId: id });
    const ics = await interviewCalendar(seat.userId, id);
    if (!ics) return new Response("This interview has no time yet.", { status: 404 });
    return new Response(ics, {
      headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'attachment; filename="interview.ics"', "cache-control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof UserError) return new Response(e.message, { status: 404 });
    throw e;
  }
}
