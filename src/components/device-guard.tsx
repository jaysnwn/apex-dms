"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as RD from "@radix-ui/react-dialog";
import { MonitorSmartphone } from "lucide-react";
import { Alert, Button } from "@/components/ui";
import { deviceLabel, lastActive, postSignOut, type DeviceState } from "@/lib/device";
import type { Note } from "@/lib/field-pulse";
import { refreshPush } from "@/lib/push-client";

// The heartbeat's notification news for the bell in the top bar (0072).
export const OFFICE_PULSE = "dms-office-pulse";
export const OFFICE_BEAT = "dms-office-beat";
export type OfficePulse = { unread: number; latest: Note[] };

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
      const { device: d, unread, latest } = (await res.json()) as { device: DeviceState } & Partial<OfficePulse>;
      if (d.status === "replaced") return postSignOut("device");
      setDevice(d);
      window.dispatchEvent(new CustomEvent<OfficePulse>(OFFICE_PULSE, { detail: { unread: unread ?? 0, latest: latest ?? [] } }));
    } catch {
      /* offline or slow: next beat */
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    void beat();
    void refreshPush(); // notifications already allowed here: keep this device's subscription with whoever is signed in
    const t = setInterval(() => { if (document.visibilityState === "visible") void beat(); }, EVERY_MS);
    const vis = () => { if (document.visibilityState === "visible") void beat(); };
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("online", vis);
    // a push arrived while the app is in front, or the bell wants fresh news: ask now
    const now = () => void beat();
    const onSw = (e: MessageEvent) => { if ((e.data as { type?: string } | null)?.type === "dms-push") now(); };
    window.addEventListener(OFFICE_BEAT, now);
    navigator.serviceWorker?.addEventListener("message", onSw);
    return () => {
      clearInterval(t); document.removeEventListener("visibilitychange", vis); window.removeEventListener("online", vis);
      window.removeEventListener(OFFICE_BEAT, now); navigator.serviceWorker?.removeEventListener("message", onSw);
    };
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

  const many = (device.devices?.length ?? 0) > 1;
  async function takeOver(replace?: string) {
    setBusy(true);
    setError(null);
    const r: { ok?: boolean; error?: string } = await fetch("/api/device", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: deviceLabel(), replace }),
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
            <RD.Title className="mt-4 text-center text-[17px] font-semibold tracking-[-0.01em] text-text">
              {many ? `Signed in on ${device.devices!.length} devices` : "Signed in on another device"}
            </RD.Title>
            {many ? (
              <p id="device-takeover-text" className="mt-2 text-center text-sm text-text-2">
                You can use the DMS on {device.limit ?? 2} devices at a time. Choose which one to log out to use this one.
              </p>
            ) : (
              <p id="device-takeover-text" className="mt-2 text-center text-sm text-text-2">
                Your login is in use on <b className="text-text">{device.device || "another device"}</b>
                {ago ? <> (last active {ago})</> : null}. The app works on one device at a time.
              </p>
            )}
            {error && <div className="mt-3"><Alert>{error}</Alert></div>}
            <div className="mt-5 grid gap-2">
              {many ? device.devices!.map((d) => (
                <div key={d.id} className="flex items-center justify-between gap-3 rounded-xl border border-line px-3 py-2.5">
                  <span className="min-w-0 text-sm">
                    <b className="block truncate text-text">{d.device || "A device"}</b>
                    <span className="text-xs text-text-2">{lastActive(d.last_seen) ? `Last active ${lastActive(d.last_seen)}` : ""}</span>
                  </span>
                  <Button size="sm" variant="secondary" onClick={() => takeOver(d.id)} disabled={busy}>Log out this one</Button>
                </div>
              )) : (
                <Button onClick={() => takeOver()} disabled={busy} className="w-full">
                  {busy ? "Switching…" : "Log out there, use this device"}
                </Button>
              )}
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
