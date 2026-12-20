"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { BellOff, BellRing, CheckCheck, CircleAlert, Info, PartyPopper, Send, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/components/ui";
import { dateTime } from "@/lib/format";
import type { Note } from "@/lib/field-pulse";
import { markNotificationsRead } from "../actions";
import { sendTestNotification } from "@/lib/push-actions";
import { disablePush, enablePush, pushState, type PushState } from "@/lib/push-client";

const TONE: Record<string, { icon: typeof Info; cls: string }> = {
  celebrate: { icon: PartyPopper, cls: "bg-amber-100 text-amber-700" },
  success: { icon: CheckCheck, cls: "bg-emerald-100 text-emerald-700" },
  warning: { icon: TriangleAlert, cls: "bg-orange-100 text-orange-700" },
  danger: { icon: CircleAlert, cls: "bg-red-100 text-red-700" },
  info: { icon: Info, cls: "bg-sky-100 text-sky-700" },
};

export function NotificationList({ notes }: { notes: Note[] }) {
  const [unreadIds] = useState(() => new Set(notes.filter((n) => !n.read_at).map((n) => n.id)));
  // Opening the list reads them; they stay highlighted until the next visit.
  useEffect(() => {
    if (unreadIds.size) void markNotificationsRead(null).then(() => window.dispatchEvent(new Event("dms-notes-read")));
  }, [unreadIds]);

  return (
    <div className="space-y-3">
      <h1 className="px-1 text-xl font-bold">Notifications</h1>
      <PushSettings />
      {notes.length === 0 ? (
        <p className="rounded-2xl bg-surface p-6 text-center text-sm text-slate-500 ring-1 ring-slate-200/70">Nothing yet. You will see targets hit, approvals and order updates here.</p>
      ) : (
        <ul className="overflow-hidden rounded-2xl bg-surface shadow-sm ring-1 ring-slate-200/70">
          {notes.map((n) => {
            const t = TONE[n.tone] ?? TONE.info;
            const body = (
              <span className="flex items-start gap-3 px-4 py-3">
                <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", t.cls)}><t.icon className="size-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className={cn("font-semibold", unreadIds.has(n.id) ? "text-text" : "text-text-2")}>{n.title}</span>
                    {unreadIds.has(n.id) && <span className="size-2 shrink-0 rounded-full bg-primary" aria-label="new" />}
                  </span>
                  {n.body && <span className="block text-sm text-slate-600">{n.body}</span>}
                  <span className="block text-xs text-slate-400">{dateTime(n.created_at)}</span>
                </span>
              </span>
            );
            return (
              <li key={n.id} className={cn("border-b border-slate-100 last:border-0", unreadIds.has(n.id) && "bg-primary-soft/40")}>
                {n.url ? <Link href={n.url} className="block active:bg-slate-50">{body}</Link> : body}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function PushSettings() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { pushState().then(setState); }, []);
  if (!state) return null;

  async function on() {
    setBusy(true);
    const r = await enablePush();
    setBusy(false);
    if (r.ok) { setState("on"); toast.success("Notifications are on"); }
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
    else toast.success("Test sent", { description: "It should appear on this phone in a few seconds." });
  }

  return (
    <section className="rounded-2xl bg-surface p-4 shadow-sm ring-1 ring-slate-200/70">
      <div className="flex items-center gap-3">
        <span className={cn("grid size-10 place-items-center rounded-xl", state === "on" ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500")}>
          {state === "on" ? <BellRing className="size-5" /> : <BellOff className="size-5" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Phone notifications {state === "on" ? "on" : "off"}</span>
          <span className="block text-xs text-slate-500">
            {state === "unsupported" ? "This browser cannot show notifications. Use Chrome, or add the app to the home screen."
              : state === "denied" ? "Blocked for this app. Allow notifications in the phone's settings → Apps → Chrome → Notifications."
                : state === "no-key" ? "Notifications are not set up on the server yet."
                  : state === "on" ? "You'll be told about targets, approvals and orders, even when the app is closed." : "Turn on to hear about targets, approvals and orders."}
          </span>
        </span>
      </div>
      {(state === "on" || state === "off") && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          {state === "on" ? (
            <>
              <button onClick={test} disabled={busy} className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-primary text-sm font-semibold text-on-fill disabled:opacity-60"><Send className="size-4" /> Send a test</button>
              <button onClick={off} disabled={busy} className="h-11 rounded-xl bg-surface text-sm font-semibold ring-1 ring-slate-300 disabled:opacity-60">Turn off</button>
            </>
          ) : (
            <button onClick={on} disabled={busy} className="col-span-2 h-11 rounded-xl bg-primary text-sm font-bold text-on-fill disabled:opacity-60">{busy ? "Turning on…" : "Turn on notifications"}</button>
          )}
        </div>
      )}
    </section>
  );
}
