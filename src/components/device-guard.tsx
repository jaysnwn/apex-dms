"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as RD from "@radix-ui/react-dialog";
import { MonitorSmartphone } from "lucide-react";
import { Alert, Button } from "@/components/ui";
import { deviceLabel, lastActive, postSignOut, type DeviceState } from "@/lib/device";

const EVERY_MS = 60_000;

// One device at a time for every login (0056), the office version of the
// salesman app's heartbeat: asks /api/device on opening, whenever the tab comes
// back to the front, and every minute.
//   • the login is in use on another device → "Log out there, use this device?"
//   • this device was taken over (or signed out by the office) → signed out here.
// The device in use stays signed in until the person signs out.
export function DeviceGuard() {
  const [device, setDevice] = useState<DeviceState | null>(null);
  const inFlight = useRef(false);
  const label = useRef("");

  const beat = useCallback(async () => {
    if (inFlight.current || !navigator.onLine) return;
    inFlight.current = true;
    try {
      if (!label.current) label.current = deviceLabel();
      const res = await fetch(`/api/device?device=${encodeURIComponent(label.current)}`, { cache: "no-store" });
      if (!res.ok) return;
      const { device: d } = (await res.json()) as { device: DeviceState };
      if (d.status === "replaced") return postSignOut("device");
      setDevice(d);
    } catch {
      /* offline or slow: next beat */
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    void beat();
    const t = setInterval(() => { if (document.visibilityState === "visible") void beat(); }, EVERY_MS);
    const vis = () => { if (document.visibilityState === "visible") void beat(); };
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("online", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); window.removeEventListener("online", vis); };
  }, [beat]);

  if (device?.status !== "other") return null;
  return <Takeover device={device} onDone={() => { setDevice({ status: "ok" }); void beat(); }} />;
}

// "You are signed in on another device" — asked on the new device. It cannot be
// closed: the person either takes the login over here or signs out here.
function Takeover({ device, onDone }: { device: DeviceState; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ago = lastActive(device.last_seen);

  async function useHere() {
    setBusy(true);
    setError(null);
    const r: { ok?: boolean; error?: string } = await fetch("/api/device", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: deviceLabel() }),
      cache: "no-store",
    })
      .then((res) => res.json())
      .catch(() => ({ error: "Network problem. Try again." }));
    setBusy(false);
    if (r.error) return setError(r.error);
    onDone();
  }

  return (
    <RD.Root open>
      <RD.Portal>
        <RD.Overlay className="fixed inset-0 z-[60] bg-black/45 backdrop-blur-[2px]" />
        <div className="pointer-events-none fixed inset-0 z-[61] flex items-end justify-center sm:items-center sm:p-4">
          <RD.Content
            aria-describedby="device-takeover-text"
            onEscapeKeyDown={(e) => e.preventDefault()}
            onPointerDownOutside={(e) => e.preventDefault()}
            onInteractOutside={(e) => e.preventDefault()}
            className="pointer-events-auto w-full rounded-t-[var(--radius-sheet)] border border-line bg-raised p-6 shadow-[var(--shadow-raised)] outline-none sm:max-w-md sm:rounded-[var(--radius-sheet)]"
          >
            <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-amber-100 text-amber-700">
              <MonitorSmartphone className="size-7" />
            </span>
            <RD.Title className="mt-4 text-center text-[17px] font-semibold tracking-[-0.01em] text-text">Signed in on another device</RD.Title>
            <p id="device-takeover-text" className="mt-2 text-center text-sm text-text-2">
              Your login is in use on <b className="text-text">{device.device || "another device"}</b>
              {ago ? <> (last active {ago})</> : null}. The app works on one device at a time.
            </p>
            {error && <div className="mt-3"><Alert>{error}</Alert></div>}
            <div className="mt-5 grid gap-2">
              <Button onClick={useHere} disabled={busy} className="w-full">
                {busy ? "Switching…" : "Log out there, use this device"}
              </Button>
              <Button variant="secondary" onClick={() => postSignOut()} disabled={busy} className="w-full">
                Cancel, sign out here
              </Button>
            </div>
            <p className="mt-3 text-center text-xs text-text-3">Lost the other device? This also signs it out.</p>
          </RD.Content>
        </div>
      </RD.Portal>
    </RD.Root>
  );
}
