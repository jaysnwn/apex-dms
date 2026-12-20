"use client";

import { time } from "@/lib/format";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Building2, CalendarOff, Clock, Hourglass, Receipt } from "lucide-react";
import { Button } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { OfficeCheck } from "@/components/office-check";
import { officePing, type OfficeState } from "@/lib/office-actions";

// Screens a salesman may open while his day is not started or is over (0073).
const OPEN = ["/m/expenses", "/m/leave", "/m/notifications", "/m/more"];
const PING_MS = 3 * 60_000;

// The salesman's day: nothing but office check-in until he checks in; route,
// orders, invoices and payments after; only expenses and leave once he checks out.
export function OfficeLock({ state, children }: { state: OfficeState | null; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [s, setS] = useState(state);
  const [action, setAction] = useState<"in" | "field" | "out" | null>(null);
  useEffect(() => setS(state), [state]);

  const applies = !!s && s.role === "salesman" && s.required;
  const working = applies && s.status === "in";

  // waiting for approval: look again every 20 s
  useEffect(() => {
    if (!applies || s.status !== "pending") return;
    const t = setInterval(() => router.refresh(), 20_000);
    return () => clearInterval(t);
  }, [applies, s?.status, router]);

  // a position every few minutes while at work (kilometres, the day's map)
  useEffect(() => {
    if (!working || !("geolocation" in navigator)) return;
    const send = () => navigator.geolocation.getCurrentPosition(
      (p) => void officePing(p.coords.latitude, p.coords.longitude, p.coords.accuracy),
      () => undefined, { enableHighAccuracy: true, maximumAge: 60_000, timeout: 20_000 });
    send();
    const t = setInterval(send, PING_MS);
    return () => clearInterval(t);
  }, [working]);

  function done(next: OfficeState) { setS(next); setAction(null); router.refresh(); }

  if (!applies) return <>{children}</>;

  if (working) {
    return (
      <>
        <div className="mx-4 mt-3 flex items-center justify-between gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-[13px] text-emerald-800 ring-1 ring-emerald-200">
          <span className="flex items-center gap-1.5"><Clock className="size-4" aria-hidden />At work since {time(s.checkin_at)}{s.late ? " · Late" : ""}</span>
          <button type="button" onClick={() => setAction("out")} className="rounded-lg bg-white px-2.5 py-1 font-medium text-emerald-800 ring-1 ring-emerald-300">Check out</button>
        </div>
        {children}
        {action === "out" && (
          <Dialog title="Check out" onClose={() => setAction(null)}>
            <OfficeCheck action="out" onDone={done} onCancel={() => setAction(null)} />
          </Dialog>
        )}
      </>
    );
  }

  if (OPEN.some((p) => pathname === p || pathname.startsWith(p + "/"))) return <>{children}</>;

  return (
    <main className="mx-auto max-w-md px-4 pt-6 pb-24">
      {s.status === "out" ? (
        <Card icon={CalendarOff} title="Your day is over" text={`Checked out at ${time(s.checkout_at)}. Orders, invoices and collections open again when you check in tomorrow.`}>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Link href="/m/expenses" className="flex items-center justify-center gap-1.5 rounded-xl bg-sunken py-3 text-sm font-medium"><Receipt className="size-4" aria-hidden />Expenses</Link>
            <Link href="/m/leave" className="flex items-center justify-center gap-1.5 rounded-xl bg-sunken py-3 text-sm font-medium"><CalendarOff className="size-4" aria-hidden />Leave</Link>
          </div>
        </Card>
      ) : s.status === "pending" ? (
        <Card icon={Hourglass} title="Waiting for approval" text="Your start-from-field request has gone to the office. This screen opens by itself once it is approved.">
          <Button variant="secondary" className="mt-4 w-full" onClick={() => router.refresh()}>Check again</Button>
        </Card>
      ) : action ? (
        <section className="rounded-2xl bg-raised p-4 shadow-[var(--shadow-card)]">
          <h1 className="mb-3 text-lg font-semibold">{action === "field" ? "Start from the field" : "Check in at the office"}</h1>
          <OfficeCheck action={action} onDone={done} onCancel={() => setAction(null)} />
        </section>
      ) : (
        <Card icon={Building2} title="Check in at the office"
          text={s.status === "refused"
            ? `Your start-from-field request was not approved${s.decision_note ? `: ${s.decision_note}` : ""}. Check in at the office to start your day.`
            : "Take a selfie at the office to start your day. Your route, orders and collections open after check-in."}>
          <Button className="mt-4 w-full" onClick={() => setAction("in")}>Check in with a selfie</Button>
          <button type="button" onClick={() => setAction("field")} className="mt-3 w-full text-center text-sm text-text-2 underline">Starting from the field today?</button>
          <p className="mt-4 text-center text-xs text-text-3">
            Not working today? <Link href="/m/leave" className="underline">Apply for leave</Link>
          </p>
        </Card>
      )}
    </main>
  );
}

function Card({ icon: Icon, title, text, children }: { icon: typeof Clock; title: string; text: string; children?: React.ReactNode }) {
  return (
    <section className="rounded-2xl bg-raised p-5 text-center shadow-[var(--shadow-card)]">
      <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-primary-soft text-primary"><Icon className="size-6" aria-hidden /></span>
      <h1 className="mt-3 text-lg font-semibold">{title}</h1>
      <p className="mt-1 text-sm text-text-2">{text}</p>
      {children}
    </section>
  );
}
