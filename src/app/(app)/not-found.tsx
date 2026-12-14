import { Oops } from "@/components/oops";

export const metadata = { title: "Not found" };

/** A job or applicant that isn't in this workspace, was archived, or that this seat doesn't reach. */
export default function AppNotFound() {
  return (
    <Oops
      title="Nothing here"
      body={<p>That job or applicant isn&apos;t in this workspace. It may have been archived, or it&apos;s on a role you aren&apos;t on.</p>}
      back={{ href: "/jobs", label: "Back to jobs" }}
    />
  );
}
