"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { BellOff, BellRing, CheckCheck, CircleAlert, Info, PartyPopper, Send, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Alert, Button, Card, Input, cn } from "@/components/ui";
import { EmptyState } from "@/components/empty-state";
import { dateTime } from "@/lib/format";
import type { Note } from "@/lib/field-pulse";
import type { NoteGroup } from "@/lib/notification-kinds";
import { sendTestNotification } from "@/lib/push-actions";
import { disablePush, enablePush, pushState, type PushState } from "@/lib/push-client";
import { markOfficeNotificationsRead, saveBigOrderAmount, setNotificationsMuted } from "./actions";

const TONE: Record<string, { icon: typeof Info; cls: string }> = {
  celebrate: { icon: PartyPopper, cls: "bg-amber-100 text-amber-700" },
  success: { icon: CheckCheck, cls: "bg-emerald-100 text-emerald-700" },
  warning: { icon: TriangleAlert, cls: "bg-orange-100 text-orange-700" },
  danger: { icon: CircleAlert, cls: "bg-red-100 text-red-700" },
  info: { icon: Info, cls: "bg-sky-100 text-sky-700" },
};

export function NotificationView({ notes, groups, muted, bigOrderAmount, canSetBigOrder }: {
  notes: Note[];
  groups: NoteGroup[];
  muted: string[];
  bigOrderAmount: number | null;
  canSetBigOrder: boolean;
}) {
  const [unreadIds] = useState(() => new Set(notes.filter((n) => !n.read_at).map((n) => n.id)));
  // Opening the page reads them; they stay highlighted until the next visit.
  useEffect(() => {
    if (unreadIds.size) void markOfficeNotificationsRead(null).then(() => window.dispatchEvent(new Event("dms-notes-read")));
  }, [unreadIds]);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <section>
        <h2 className="mb-3 text-lg font-semibold">Latest</h2>
        <Card>
          {notes.length === 0 ? (
            <EmptyState art="check" title="Nothing yet">
              Orders, payments, check-ins and approvals will show here as they happen.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {notes.map((n) => {
                const t = TONE[n.tone] ?? TONE.info;
                const isNew = unreadIds.has(n.id);
                const body = (
                  <span className="flex items-start gap-3 px-4 py-2.5">
                    <span className={cn("mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl", t.cls)}><t.icon className="size-[18px]" aria-hidden /></span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className={cn("font-medium", isNew ? "text-text" : "text-text-2")}>{n.title}</span>
                        {isNew && <span className="size-2 shrink-0 rounded-full bg-primary" aria-label="new" />}
                      </span>
                      {n.body && <span className="block text-text-2">{n.body}</span>}
                      <span className="block text-xs text-text-3">{dateTime(n.created_at)}</span>
                    </span>
                  </span>
                );
                return (
                  <li key={n.id} className={cn(isNew && "bg-primary-soft/40")}>
                    {n.url ? <Link href={n.url} className="block hover:bg-sunken">{body}</Link> : body}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </section>

      <div className="space-y-6 self-start">
        <PhoneCard />
        <KindsCard groups={groups} muted={muted} bigOrderAmount={bigOrderAmount} canSetBigOrder={canSetBigOrder} />
      </div>
    </div>
  );
}

// Phone (or computer) notifications on this device.
function PhoneCard() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { pushState().then(setState); }, []);

  async function on() {
    setBusy(true);
    const r = await enablePush();
    setBusy(false);
    if (r.ok) { setState("on"); toast.success("Notifications are on for this device"); }
    else toast.error(r.error ?? "Could not turn on notifications");
  }
  async function off() {
    setBusy(true);
    await disablePush();
    setBusy(false);
    setState("off");
  }
  async function test() {
    setBusy(true);
    const r = await sendTestNotification().catch(() => ({ error: "Network problem" }));
    setBusy(false);
    if ("error" in r && r.error) toast.error(r.error);
    else toast.success("Test sent", { description: "Put the app in the background: it should ring in a few seconds." });
  }

  return (
    <Card className="p-5">
      <div className="flex items-start gap-3">
        <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", state === "on" ? "bg-emerald-100 text-emerald-700" : "bg-sunken text-text-2")}>
          {state === "on" ? <BellRing className="size-5" aria-hidden /> : <BellOff className="size-5" aria-hidden />}
        </span>
        <div className="min-w-0">
          <h2 className="font-semibold">Notifications on this device {state === "on" ? "are on" : "are off"}</h2>
          <p className="mt-1 text-[13px] text-text-2">
            {state === null ? "Checking…"
              : state === "unsupported" ? "This browser cannot show notifications. On a phone, open the DMS in Chrome or install it from Chrome's menu."
                : state === "denied" ? "Blocked for this app. Allow them in the phone's Settings → Apps → Chrome → Notifications, then come back."
                  : state === "no-key" ? "Notifications are not set up on the server yet."
                    : state === "on" ? "You'll hear about orders, payments and visits even when the app is closed."
                      : "Turn on to hear about orders, payments and visits even when the app is closed. Do it on each phone or computer you use."}
          </p>
        </div>
      </div>
      {(state === "on" || state === "off") && (
        <div className="mt-4 flex flex-wrap gap-2">
          {state === "on" ? (
            <>
              <Button onClick={test} disabled={busy}><Send className="size-4" aria-hidden /> Send a test</Button>
              <Button variant="secondary" onClick={off} disabled={busy}>Turn off here</Button>
            </>
          ) : (
            <Button onClick={on} disabled={busy}>{busy ? "Turning on…" : "Turn on notifications"}</Button>
          )}
        </div>
      )}
      {state === "on" && (
        <p className="mt-4 text-xs text-text-3">
          Late or missing on a Realme, Xiaomi, Oppo or Vivo phone? Settings → Apps → Chrome → Battery → No restrictions.
        </p>
      )}
    </Card>
  );
}

// Which kinds to hear about: each person's own choice.
function KindsCard({ groups, muted, bigOrderAmount, canSetBigOrder }: {
  groups: NoteGroup[]; muted: string[]; bigOrderAmount: number | null; canSetBigOrder: boolean;
}) {
  const [off, setOff] = useState(() => new Set(muted));
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function toggle(kinds: string[], on: boolean) {
    const before = new Set(off);
    const next = new Set(off);
    for (const k of kinds) { if (on) next.delete(k); else next.add(k); }
    setOff(next);
    setError(null);
    start(async () => {
      const r = await setNotificationsMuted(kinds, !on);
      if (r.error) { setOff(before); setError(r.error); }
    });
  }

  if (!groups.length) return null;
  return (
    <Card className="p-5">
      <h2 className="mb-1 font-semibold">What to hear about</h2>
      <p className="mb-5 text-[13px] text-text-2">Your own choice; it changes nothing for anyone else.</p>
      <div className="space-y-5">
        {groups.map((g) => (
          <fieldset key={g.title}>
            <legend className="mb-2 text-[13px] font-medium text-text">{g.title}</legend>
            <div className="space-y-2">
              {g.switches.map((s) => {
                const on = !s.kinds.every((k) => off.has(k));
                return (
                  <div key={s.key}>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" className="size-4 accent-primary" checked={on} disabled={pending} onChange={(e) => toggle(s.kinds, e.target.checked)} />
                      {s.label}
                    </label>
                    {s.key === "big" && <BigOrderAmount value={bigOrderAmount} canSet={canSetBigOrder} />}
                  </div>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
      {error && <div className="mt-4"><Alert>{error}</Alert></div>}
    </Card>
  );
}

function BigOrderAmount({ value, canSet }: { value: number | null; canSet: boolean }) {
  const [text, setText] = useState(value ? String(Math.round(value)) : "");
  const [saved, setSaved] = useState(value);
  const [pending, start] = useTransition();

  if (!canSet) {
    return <p className="mt-1 pl-6 text-xs text-text-3">{saved ? `Orders of ₹${Math.round(saved).toLocaleString("en-IN")} and above (set by the Super Administrator)` : "Switched off: the Super Administrator has not set an amount."}</p>;
  }
  function save() {
    const n = text.trim() === "" ? null : Number(text.replace(/[,₹\s]/g, ""));
    start(async () => {
      const r = await saveBigOrderAmount(n);
      if (r.error) toast.error(r.error);
      else { setSaved(n); toast.success(n ? `Big orders: ₹${n.toLocaleString("en-IN")} and above` : "Big-order notices switched off"); }
    });
  }
  return (
    <div className="mt-2 pl-6">
      <label htmlFor="big-order" className="mb-1.5 block text-[13px] font-medium text-text">Big order from (₹), for every admin</label>
      <div className="flex gap-2">
        <Input id="big-order" inputMode="numeric" placeholder="e.g. 50000" value={text} onChange={(e) => setText(e.target.value)} className="max-w-40" />
        <Button variant="secondary" onClick={save} disabled={pending || text === (saved ? String(Math.round(saved)) : "")}>{pending ? "Saving…" : "Save"}</Button>
      </div>
      <p className="mt-1 text-xs text-text-3">{saved ? "Leave empty and save to switch off." : "Empty: no big-order notices yet."}</p>
    </div>
  );
}
