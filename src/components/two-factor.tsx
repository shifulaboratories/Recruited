"use client";

import { useActionState } from "react";
import { confirmTwoFactorAction, renewRecoveryCodesAction, type TwoFactorState } from "@/server/actions";

/** The key, in groups of four, as people type it into an app by hand. */
function grouped(secret: string) {
  return secret.match(/.{1,4}/g)?.join(" ") ?? secret;
}

function Codes({ codes, next }: { codes: string[]; next: string }) {
  return (
    <div className="space-y-3" role="status">
      <p className="text-[13px]">
        Two-factor sign-in is on. These are your recovery codes. Each signs you in once if you lose your phone. Keep them somewhere safe, like a password manager; this is the only
        time they&apos;re shown.
      </p>
      <ul className="grid grid-cols-2 gap-1.5 font-mono text-[13px] inset p-3" aria-label="Recovery codes">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <a className="btn btn-primary text-xs" href={next}>
        I&apos;ve saved them
      </a>
    </div>
  );
}

/** Step two of setting up: the key to add to an app, and the code it shows. */
export function TwoFactorConfirm({ secret, uri, next }: { secret: string; uri: string; next: string }) {
  const [state, run, pending] = useActionState<TwoFactorState, FormData>(confirmTwoFactorAction, undefined);
  if (state?.codes) return <Codes codes={state.codes} next={next} />;
  return (
    <form action={run} className="space-y-3 text-[13px]">
      <ol className="list-decimal pl-5 space-y-2">
        <li>
          In your authenticator app (1Password, Google Authenticator, Authy or any other), add an account and type this key, or{" "}
          <a className="underline" href={uri}>
            open it in the app
          </a>{" "}
          on this device.
          <code className="block mt-1.5 font-mono text-[14px] tracking-wider inset px-3 py-2 select-all" aria-label="Setup key">
            {grouped(secret)}
          </code>
        </li>
        <li>
          <label className="block space-y-1">
            <span>Type the six digits it shows.</span>
            <input className="field font-mono tracking-widest max-w-40" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} required />
          </label>
        </li>
      </ol>
      <div className="flex items-center gap-3">
        <button className="btn btn-primary" disabled={pending}>
          {pending ? "Working…" : "Turn on"}
        </button>
        {state?.error && <span className="text-rt-destructive">{state.error}</span>}
      </div>
    </form>
  );
}

/** New recovery codes, replacing the old ones, shown once. */
export function RenewRecoveryCodes() {
  const [state, run, pending] = useActionState<TwoFactorState>(renewRecoveryCodesAction, undefined);
  if (state?.codes) return <Codes codes={state.codes} next="/settings?tab=account" />;
  return (
    <form action={run} className="flex items-center gap-3">
      <button className="btn text-xs" disabled={pending}>
        {pending ? "Working…" : "New recovery codes"}
      </button>
      {state?.error && <span className="text-rt-destructive text-[12.5px]">{state.error}</span>}
    </form>
  );
}
