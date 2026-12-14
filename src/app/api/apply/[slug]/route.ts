import { after } from "next/server";
import { submitApplication, surveyLink } from "@/lib/data/public";
import { sendReceipt } from "@/lib/data/mailbox";
import { handlePublicSubmit } from "@/lib/public-submit";
import { timed, withTiming } from "@/lib/timing";

export const dynamic = "force-dynamic";

/**
 * The apply page posts here. Public: the listing slug names the workspace.
 * The receipt goes after the response, so the applicant never waits on
 * someone's mail server and a mail failure never reaches them.
 */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return timed(async () => {
    const { slug } = await params;
    const res = await handlePublicSubmit(request, "apply", slug, async (p) => {
      const r = await submitApplication(slug, p);
      // A repeat of a send that already landed gets no second receipt.
      if (!r.repeat) after(() => sendReceipt(r.userId, r.applicationId));
      // The voluntary survey, when the job offers it: a link to their own status page, for the thank-you screen.
      const survey = await surveyLink(r.applicationId);
      return survey ? { survey } : undefined;
    });
    return withTiming(res);
  });
}
