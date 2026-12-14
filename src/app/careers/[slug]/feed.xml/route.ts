import { careersFeed } from "@/lib/data/public";
import { baseUrlFromRequest } from "@/lib/auth";
import { toHtml } from "@/lib/boards";

export const dynamic = "force-dynamic";

const JOB_TYPE: Record<string, string> = { full_time: "fulltime", part_time: "parttime", contract: "contract", internship: "internship", temporary: "temporary" };

const cdata = (t: string) => `<![CDATA[${t.replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;

/**
 * The careers page as XML in Indeed's feed format, which most job aggregators
 * read: /careers/<slug>/feed.xml. Only what the careers page already shows,
 * plus each listing's text. Give this address to a board that takes a feed.
 */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const feed = await careersFeed((await params).slug);
  if (!feed) return new Response("There's no careers page at this address.", { status: 404 });
  const base = await baseUrlFromRequest(request);
  const jobs = feed.jobs.map((j) => {
    const salary =
      j.salaryMin || j.salaryMax
        ? `${j.salaryCurrency} ${[j.salaryMin, j.salaryMax].filter(Boolean).map((n) => n!.toLocaleString("en-US")).join(" - ")} per ${j.salaryPeriod}`
        : "";
    return [
      "  <job>",
      `    <title>${cdata(j.title)}</title>`,
      `    <date>${cdata(j.date.toUTCString())}</date>`,
      `    <referencenumber>${cdata(j.id)}</referencenumber>`,
      `    <url>${cdata(`${base}${j.applyPath}`)}</url>`,
      `    <company>${cdata(feed.company)}</company>`,
      `    <city>${cdata(j.location)}</city>`,
      `    <remotetype>${cdata(j.workplace === "remote" ? "Fully remote" : j.workplace === "hybrid" ? "Hybrid remote" : "")}</remotetype>`,
      `    <description>${cdata(toHtml(j.body))}</description>`,
      salary ? `    <salary>${cdata(salary)}</salary>` : "",
      `    <jobtype>${cdata(JOB_TYPE[j.employmentType] ?? j.employmentType)}</jobtype>`,
      "  </job>",
    ]
      .filter(Boolean)
      .join("\n");
  });
  const xml = [
    '<?xml version="1.0" encoding="utf-8"?>',
    "<source>",
    `  <publisher>${cdata(feed.company || "Recruited")}</publisher>`,
    `  <publisherurl>${cdata(feed.companyWebsite || `${base}`)}</publisherurl>`,
    `  <lastBuildDate>${cdata(new Date().toUTCString())}</lastBuildDate>`,
    ...jobs,
    "</source>",
    "",
  ].join("\n");
  return new Response(xml, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=900" } });
}
