import { answerOffer } from "@/lib/data/public";
import { offerPath } from "@/lib/data/interviews";
import { UserError } from "@/lib/data/errors";
import { overLimit } from "@/lib/data/ratelimit";
import { recordError } from "@/lib/data/system";

export const dynamic = "force-dynamic";

/** The offer page's Accept and Decline post here as a plain form and land back on the page. Public: the token is the applicant's. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const back = (q: string) => new Response(null, { status: 303, headers: { location: `${offerPath(token)}?${q}` } });
  if (await overLimit(request, "offer", token)) return back("e=busy");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return back("e=invalid");
  }
  try {
    await answerOffer(token, { accept: form.get("answer") === "accept", name: String(form.get("name") ?? "") });
    return back("done=1");
  } catch (e) {
    if (e instanceof UserError) return back(`e=${/full name/.test(e.message) ? "name" : /replaced/.test(e.message) ? "replaced" : "closed"}`);
    await recordError("offer", e);
    return back("e=server");
  }
}
