"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import * as RD from "@radix-ui/react-dialog";
import { BellRing, Smartphone, X } from "lucide-react";
import { toast } from "sonner";
import type { DeviceState, Note, Pulse } from "@/lib/field-pulse";
import { claimDevice } from "./actions";
import { deviceLabel, enablePush, pushState, refreshPush } from "@/lib/push-client";

const EVERY_MS = 60_000;
const SEEN_KEY = "dms_m_seen_notes";

// The salesman app's heartbeat: once on opening, whenever it comes back to the
// front, and every minute. It keeps the bell's count, pops up new notifications
// while the app is open, and enforces one phone at a time:
//   • another phone is in use → "Log out there and continue here?"
//   • this phone was taken over (or reset by the office) → signed out here.
export function useFieldPulse() {
  const router = useRouter();
  const [unread, setUnread] = useState(0);
  const [device, setDevice] = useState<DeviceState | null>(null);
  const inFlight = useRef(false);
  const label = useRef("");

  const beat = useCallback(async () => {
    if (inFlight.current || (typeof navigator !== "undefined" && !navigator.onLine)) return;
    inFlight.current = true;
    try {
      if (!label.current) label.current = deviceLabel();
      const res = await fetch(`/api/m/pulse?device=${encodeURIComponent(label.current)}`, { cache: "no-store" });
      if (!res.ok) return;
      const p = (await res.json()) as Pulse;
      setUnread(p.unread);
      setDevice(p.device);
      if (p.device.status === "replaced") {
        signOutHere();
        return;
      }
      showNew(p.latest, router.push);
      setBadge(p.unread);
    } catch {
      /* offline or slow: next beat */
    } finally {
      inFlight.current = false;
    }
  }, [router]);

  useEffect(() => {
    void beat();
    void refreshPush();
    const t = setInterval(() => { if (document.visibilityState === "visible") void beat(); }, EVERY_MS);
    const vis = () => { if (document.visibilityState === "visible") void beat(); };
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("online", vis);
    const read = () => { setUnread(0); setBadge(0); };
    window.addEventListener("dms-notes-read", read);
    // a push arrived while the app is in front: fetch it now and show it inside the app
    const onSw = (e: MessageEvent) => { if ((e.data as { type?: string } | null)?.type === "dms-push") void beat(); };
    navigator.serviceWorker?.addEventListener("message", onSw);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); window.removeEventListener("online", vis); window.removeEventListener("dms-notes-read", read); navigator.serviceWorker?.removeEventListener("message", onSw); };
  }, [beat]);

  return { unread, setUnread, device, setDevice, beat };
}

function setBadge(n: number) {
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  try {
    if (n > 0) void nav.setAppBadge?.(n);
    else void nav.clearAppBadge?.();
  } catch { /* not supported */ }
}

// A pop-up for each notification that arrived since the app last looked (once each).
function showNew(latest: Note[], go: (url: string) => void) {
  let seen: string[] = [];
  try { seen = JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? "[]"); } catch { seen = []; }
  const first = seen.length === 0 && !sessionStorage.getItem(SEEN_KEY);
  const fresh = latest.filter((n) => !seen.includes(n.id));
  try { sessionStorage.setItem(SEEN_KEY, JSON.stringify([...seen, ...fresh.map((n) => n.id)].slice(-50))); } catch { /* private mode */ }
  // On opening the app, the bell shows what is waiting; pop-ups are for what arrives while it is open.
  if (first) return;
  for (const n of fresh.slice(0, 2).reverse()) {
    const opts = { description: n.body ?? undefined, duration: n.tone === "celebrate" ? 8000 : 5000, action: n.url ? { label: "Open", onClick: () => go(n.url!) } : undefined };
    if (n.tone === "celebrate" || n.tone === "success") toast.success(n.title, opts);
    else if (n.tone === "danger") toast.error(n.title, opts);
    else if (n.tone === "warning") toast.warning(n.title, opts);
    else toast(n.title, opts);
  }
}

// Sign this phone out (it was taken over by another phone).
function signOutHere() {
  const f = document.createElement("form");
  f.method = "post";
  f.action = "/auth/signout?reason=device";
  document.body.appendChild(f);
  f.submit();
}

// "You are signed in on another phone" — asked on the new phone.
export function DeviceTakeover({ device, onDone }: { device: DeviceState; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const since = device.last_seen ? new Date(device.last_seen) : null;
  const ago = since ? Math.max(0, Math.round((Date.now() - since.getTime()) / 60000)) : null;

  async function useHere() {
    setBusy(true);
    setError(null);
    const r = await claimDevice(deviceLabel()).catch(() => ({ error: "Network problem. Try again." }));
    setBusy(false);
    if ("error" in r && r.error) return setError(r.error);
    onDone();
  }

  return (
    <RD.Root open>
      <RD.Portal>
        <RD.Overlay className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-[2px]" />
        <RD.Content aria-describedby={undefined} className="fixed inset-x-4 top-1/2 z-[61] mx-auto max-w-sm -translate-y-1/2 rounded-3xl bg-raised p-6 shadow-[var(--shadow-raised)] outline-none">
          <span className="mx-auto grid size-16 place-items-center rounded-2xl bg-amber-100 text-amber-700"><Smartphone className="size-8" /></span>
          <RD.Title className="mt-4 text-center text-xl font-bold">Signed in on another phone</RD.Title>
          <p className="mt-2 text-center text-sm text-text-2">
            Your login is in use on <b className="text-text">{device.device || "another phone"}</b>
            {ago !== null ? <> (last active {ago < 1 ? "just now" : ago < 60 ? `${ago} min ago` : `${Math.round(ago / 60)} h ago`})</> : null}.
            The app works on one phone at a time.
          </p>
          {error && <p className="mt-3 rounded-xl bg-red-50 p-2.5 text-sm text-red-800">{error}</p>}
          <div className="mt-5 grid gap-2">
            <button onClick={useHere} disabled={busy} className="h-13 min-h-12 rounded-2xl bg-primary text-base font-bold text-on-fill disabled:opacity-60">
              {busy ? "Switching…" : "Log out there, use this phone"}
            </button>
            <button onClick={() => { const f = document.createElement("form"); f.method = "post"; f.action = "/auth/signout"; document.body.appendChild(f); f.submit(); }} disabled={busy}
              className="h-12 rounded-2xl bg-surface font-semibold text-text ring-1 ring-line">
              Cancel, sign out here
            </button>
          </div>
          <p className="mt-3 text-center text-xs text-text-3">Lost the other phone? This also signs it out.</p>
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  );
}

// Turn on phone notifications: shown once until he answers (or hides it).
export function NotifyPrompt() {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let hidden = false;
    try { hidden = localStorage.getItem("dms_m_notify_prompt") === "hide"; } catch { /* ignore */ }
    if (hidden) return;
    pushState().then((s) => setShow(s === "off"));
  }, []);
  if (!show) return null;
  function hide() {
    try { localStorage.setItem("dms_m_notify_prompt", "hide"); } catch { /* ignore */ }
    setShow(false);
  }
  async function on() {
    setBusy(true);
    const r = await enablePush();
    setBusy(false);
    if (r.ok) { toast.success("Notifications are on", { description: "You'll hear about targets, approvals and orders." }); setShow(false); }
    else { toast.error(r.error ?? "Could not turn on notifications"); hide(); }
  }
  return (
    <div className="mx-3 mt-3 flex items-center gap-3 rounded-2xl bg-sky-50 p-3 ring-1 ring-sky-200">
      <BellRing className="size-6 shrink-0 text-sky-700" />
      <span className="min-w-0 flex-1 text-sm text-sky-950"><b>Turn on notifications</b><span className="block text-xs text-sky-800">Target hit, expense approved, order invoiced…</span></span>
      <button onClick={on} disabled={busy} className="h-10 shrink-0 rounded-xl bg-primary px-3 text-sm font-bold text-on-fill disabled:opacity-60">{busy ? "…" : "Turn on"}</button>
      <button onClick={hide} aria-label="Not now" className="grid size-9 shrink-0 place-items-center rounded-full text-sky-700"><X className="size-4" /></button>
    </div>
  );
}
