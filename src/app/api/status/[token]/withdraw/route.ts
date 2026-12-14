import { withdrawApplication } from "@/lib/data/public";
import { UserError } from "@/lib/data/errors";
import { overLimit } from "@/lib/data/ratelimit";
import { recordError } from "@/lib/data/system";
import { statusPath } from "@/lib/applicant-status";

export const dynamic = "force-dynamic";

/**
 * The status page's Withdraw button posts here as a plain form, so it works
 * without JavaScript, and lands back on the status page. Public: the token in
 * the path is the applicant's own.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const back = (note: string) => new Response(null, { status: 303, headers: { location: `${statusPath(token)}?${note}` } });
  if (await overLimit(request, "withdraw", token)) return back("e=busy");
  try {
    await withdrawApplication(token);
    return back("withdrawn=1");
  } catch (e) {
    if (e instanceof UserError) return back("e=invalid");
    await recordError("withdraw", e);
    return back("e=server");
  }
}
