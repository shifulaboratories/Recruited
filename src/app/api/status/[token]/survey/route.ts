import { answerSurvey } from "@/lib/data/public";
import { UserError } from "@/lib/data/errors";
import { overLimit } from "@/lib/data/ratelimit";
import { recordError } from "@/lib/data/system";
import { statusPath } from "@/lib/applicant-status";

export const dynamic = "force-dynamic";

/**
 * The voluntary demographics survey on the status page posts here as a plain
 * form and lands back on the page. Public: the token in the path is the
 * applicant's own. Answers go to their own table, never to the application.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const back = (note: string) => new Response(null, { status: 303, headers: { location: `${statusPath(token)}?${note}#survey` } });
  if (await overLimit(request, "survey", token)) return back("e=busy");
  try {
    const form = await request.formData();
    await answerSurvey(token, Object.fromEntries([...form.entries()].map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 64) : ""])));
    return back("survey=1");
  } catch (e) {
    if (e instanceof UserError) return back("e=invalid");
    await recordError("survey", e);
    return back("e=server");
  }
}
