import { setBlindReview } from "@/server/actions";

/** Turns blind review on or off for this browser. A plain form, so it works before any script loads. */
export function BlindToggle({ on }: { on: boolean }) {
  return (
    <form action={setBlindReview.bind(null, !on)}>
      <button className="btn text-xs" aria-pressed={on} title={on ? "Show names, contact details and avatars again" : "Hide names, contact details and avatars while you rank"}>
        {on ? "Blind review: on" : "Blind review"}
      </button>
    </form>
  );
}
