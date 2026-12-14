import Link from "next/link";
import { Lockup } from "@/components/brand";
import { Oops } from "@/components/oops";

export const metadata = { title: "Not found", robots: { index: false } };

/**
 * Any address that goes nowhere, including a public link (apply, form,
 * booking, status, score) whose role closed or whose owner switched it off.
 * It can't tell which, so it names the likely reasons and doesn't guess.
 */
export default function NotFound() {
  return (
    <main className="max-w-[640px] mx-auto px-4 py-10 md:py-16 space-y-6">
      <Lockup />
      <Oops
        title="This link doesn't go anywhere"
        body={
          <>
            <p>The page may have been taken down, the role may have closed, or the link may have been mistyped or cut short when it was copied.</p>
            <p>If someone sent it to you, ask them for a fresh one.</p>
          </>
        }
      />
      <p className="text-[12.5px] text-rt-faint">
        Work here?{" "}
        <Link href="/jobs" className="link">
          Go to your jobs
        </Link>
        .
      </p>
    </main>
  );
}
