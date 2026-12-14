"use client";

import { Lockup } from "@/components/brand";
import { Oops } from "@/components/oops";

/**
 * A public page (an apply form, a status page, a booking link) or a sign-in
 * page failed. The person here is often an applicant, so it says what to do
 * without mentioning the instance or its owner.
 */
export default function PublicError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="max-w-[640px] mx-auto px-4 py-10 md:py-16 space-y-6">
      <Lockup />
      <Oops
        title="This page didn't load"
        body={
          <>
            <p>Something went wrong on our side. If you were filling in a form, your answers are still in it: try again and send it once more.</p>
            <p>If it keeps happening, write to whoever sent you the link and mention the reference below.</p>
          </>
        }
        reference={error.digest}
      >
        <button className="btn btn-primary" onClick={reset}>
          Try again
        </button>
      </Oops>
    </main>
  );
}
