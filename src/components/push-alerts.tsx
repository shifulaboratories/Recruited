"use client";

import { useEffect, useState } from "react";
import { pushPublicKeyAction, subscribePushAction, unsubscribePushAction } from "@/server/actions";

/**
 * Turn A-tier alerts on or off for the device you're on. The browser asks
 * once; then the service worker (/sw.js) shows each alert, and a tap opens
 * the applicant. On an iPhone or iPad, Safari only allows it from Recruited
 * added to the Home Screen, so this says how when that's the reason.
 */
type State = "loading" | "unsupported" | "ios-install" | "denied" | "off" | "on";

function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "browser";
  const app = matchMedia("(display-mode: standalone)").matches ? ", installed" : "";
  return `${os}, ${browser}${app}`;
}

export function PushAlerts() {
  const [state, setState] = useState<State>("loading");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const ios = /iPhone|iPad/.test(navigator.userAgent);
      const installed = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone;
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        setState(ios && !installed ? "ios-install" : "unsupported");
        return;
      }
      if (Notification.permission === "denied") return setState("denied");
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      setState(sub ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);

  const turnOn = async () => {
    setBusy(true);
    setError("");
    try {
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      if ((await Notification.requestPermission()) !== "granted") return setState("denied");
      const key = await pushPublicKeyAction();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      const r = await subscribePushAction({ endpoint: json.endpoint, keys: json.keys, label: deviceLabel() });
      if (r.error) {
        await sub.unsubscribe();
        setError(r.error);
      } else setState("on");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The browser didn't allow it.");
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await unsubscribePushAction(sub.endpoint);
        await sub.unsubscribe();
      }
      setState("off");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      {state === "on" && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="chip" style={{ ["--tone" as string]: "var(--rt-success)" }}>
            <span className="dot live-dot" /> On for this device
          </span>
          <button type="button" className="btn btn-quiet text-xs" disabled={busy} onClick={turnOff}>
            Turn off here
          </button>
        </div>
      )}
      {state === "off" && (
        <button type="button" className="btn btn-primary text-xs" disabled={busy} onClick={turnOn}>
          {busy ? "Asking the browser…" : "Turn on alerts on this device"}
        </button>
      )}
      {state === "ios-install" && (
        <p className="text-[12.5px] text-rt-muted">
          On an iPhone or iPad, add Recruited to your Home Screen first: tap Share, then Add to Home Screen. Open it from there and turn alerts on here.
        </p>
      )}
      {state === "denied" && <p className="text-[12.5px] text-rt-muted">This browser is set to block notifications from this site. Allow them in the browser&apos;s site settings, then come back.</p>}
      {state === "unsupported" && <p className="text-[12.5px] text-rt-muted">This browser can&apos;t receive alerts. Chrome, Edge, Firefox and Safari can.</p>}
      {error && <p className="text-[12.5px] text-rt-destructive">{error}</p>}
    </div>
  );
}
