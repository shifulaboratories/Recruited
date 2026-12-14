"use client";

import { useEffect } from "react";
import { Oops } from "@/components/oops";

/**
 * A page inside the app failed while it rendered. The sidebar stays, so the
 * way out is one click; "Try again" re-renders only this page. The server
 * already recorded the failure (src/instrumentation.ts), under this reference.
 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    document.title = "Something went wrong · recruited.tools";
  }, []);
  return (
    <Oops
      title="This page didn't load"
      body={
        <>
          <p>Something failed on the server while it put this page together.</p>
          <p>Try again in a moment. If it keeps happening, the instance owner can find it under Settings, Advanced, Health, with the reference below.</p>
        </>
      }
      reference={error.digest}
      back={{ href: "/jobs", label: "Back to jobs" }}
    >
      <button className="btn btn-primary" onClick={reset}>
        Try again
      </button>
    </Oops>
  );
}
