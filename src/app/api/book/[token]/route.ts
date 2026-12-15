import { after } from "next/server";
import { bookSlot, bookingIcs } from "@/lib/data/public";
import { sendBookingConfirmation } from "@/lib/data/mailbox";
import { UserError } from "@/lib/data/errors";
import { overLimit, TOO_MANY } from "@/lib/data/ratelimit";
import { recordError } from "@/lib/data/system";
import { validTimeZone } from "@/lib/ics";
import { readCapped } from "@/lib/body";

export const dynamic = "force-dynamic";

/** An applicant picks one of the offered interview times. Public: the token names the interview. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (await overLimit(request, "book", token)) return Response.json({ error: TOO_MANY }, { status: 429 });
  let slot = "";
  let timeZone = "";
  try {
    const raw = JSON.parse((await readCapped(request, 8_000)) ?? "") as { slot?: unknown; timeZone?: unknown };
    slot = typeof raw.slot === "string" ? raw.slot.slice(0, 64) : "";
    timeZone = validTimeZone(raw.timeZone);
  } catch {
    return Response.json({ error: "That didn't arrive in one piece. Try again." }, { status: 400 });
  }
  try {
    const r = await bookSlot(token, slot, timeZone);
    // The confirmation goes after the answer, so the applicant never waits on a mail server.
    after(() => sendBookingConfirmation(r.userId, r.interviewId));
    return Response.json({ scheduledAt: r.scheduledAt });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    await recordError("book", e);
    return Response.json({ error: "Something went wrong on our side. Try again in a moment." }, { status: 500 });
  }
}

/** The booked time as a calendar file, for the applicant to add. Public: the token names the interview. */
export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const ics = await bookingIcs((await params).token);
  if (!ics) return new Response("There's no time booked on this link.", { status: 404 });
  return new Response(ics, {
    headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'attachment; filename="interview.ics"', "cache-control": "private, no-store" },
  });
}
