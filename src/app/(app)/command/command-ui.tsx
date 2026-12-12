"use client";

import { createContext, useContext, useMemo, useState, useTransition, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import * as m from "motion/react-m";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { Button, Card, Input, cn } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { ColumnChart } from "@/components/charts";
import { SuccessCheck } from "@/components/anim/success-check";
import { inr } from "@/lib/format";
import { spring } from "@/lib/motion";
import { bucketKey, bucketLabel, defaultGrain, modeQuery, navLabel, periodMode, shortDate, stepQuery, weekLabel, type Grain, type Mode, type Period } from "@/lib/periods";
import type { Point } from "./data-shapes";

// ---------------------------------------------------------------------------
// The filter at the top drives every section. While a new period loads, the
// figures fade back a little instead of jumping.
// ---------------------------------------------------------------------------
const Pending = createContext<{ pending: boolean; go: (q: string) => void }>({ pending: false, go: () => {} });

export function CommandArea({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = useTransition();
  const go = (q: string) => start(() => router.push(`${pathname}?${q}`, { scroll: false }));
  return <Pending.Provider value={{ pending, go }}>{children}</Pending.Provider>;
}

export function Figures({ children, className }: { children: ReactNode; className?: string }) {
  const { pending } = useContext(Pending);
  return (
    <div aria-busy={pending} className={cn("transition-opacity duration-200", pending && "pointer-events-none opacity-55", className)}>
      {children}
    </div>
  );
}

const MODES: { value: Mode; label: string; unit: string }[] = [
  { value: "day", label: "Today", unit: "day" },
  { value: "week", label: "Week", unit: "week" },
  { value: "month", label: "Month", unit: "month" },
  { value: "year", label: "Year", unit: "year" },
];

// Today / Week / Month / Year, arrows to step back and forward, and a calendar
// for any other dates. Every figure on the page follows it.
export function PeriodBar({ period, today }: { period: Period; today: string }) {
  const { go, pending } = useContext(Pending);
  const mode = periodMode(period);
  const anchor = period.to < today ? period.to : today;
  const prev = stepQuery(period, -1, today);
  const next = stepQuery(period, 1, today);
  const unit = MODES.find((x) => x.value === mode)?.unit ?? "period";
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="group" aria-label="Period" className="inline-grid auto-cols-fr grid-flow-col rounded-full bg-sunken p-1">
        {MODES.map((o) => {
          const on = mode === o.value;
          return (
            <button key={o.value} type="button" aria-pressed={on} onClick={() => go(modeQuery(o.value, o.value === "day" ? today : anchor, today))}
              className={cn("relative h-9 rounded-full px-4 text-[13px] font-medium transition-colors", on ? "text-text" : "text-text-2 hover:text-text")}>
              {on && <m.span layoutId="cc-mode" className="absolute inset-0 rounded-full bg-surface shadow-[var(--shadow-card)]" transition={spring.snappy} />}
              <span className="relative">{o.label}</span>
            </button>
          );
        })}
      </div>
      <div className="inline-flex h-11 items-center rounded-full border border-line bg-surface px-1 shadow-[var(--shadow-card)]">
        {mode && (
          <button type="button" aria-label={`Previous ${unit}`} disabled={!prev || pending} onClick={() => prev && go(prev)}
            className="grid size-9 place-items-center rounded-full text-text-2 transition-[transform,background-color] hover:bg-sunken hover:text-text active:scale-95 disabled:pointer-events-none disabled:text-text-3">
            <ChevronLeft className="size-[18px]" aria-hidden />
          </button>
        )}
        <span className={cn("tabular min-w-32 text-center text-sm font-semibold whitespace-nowrap text-text", !mode && "px-3")}>{navLabel(period)}</span>
        {mode && (
          <button type="button" aria-label={`Next ${unit}`} disabled={!next || pending} onClick={() => next && go(next)}
            className="grid size-9 place-items-center rounded-full text-text-2 transition-[transform,background-color] hover:bg-sunken hover:text-text active:scale-95 disabled:pointer-events-none disabled:text-text-3">
            <ChevronRight className="size-[18px]" aria-hidden />
          </button>
        )}
      </div>
      <button type="button" aria-label="Choose dates" onClick={() => setOpen(true)}
        className={cn("grid size-11 place-items-center rounded-full border shadow-[var(--shadow-card)] transition-[transform,background-color] active:scale-95",
          mode ? "border-line bg-surface text-text hover:bg-sunken" : "border-transparent bg-primary-soft text-primary-text")}>
        <CalendarDays className="size-5" aria-hidden />
      </button>
      {open && (
        <Dialog title="Choose dates" onClose={() => setOpen(false)}>
          <div className="grid grid-cols-2 gap-3">
            <div><label htmlFor="cc-from" className="mb-1 block text-xs text-text-2">From</label><Input id="cc-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></div>
            <div><label htmlFor="cc-to" className="mb-1 block text-xs text-text-2">To</label><Input id="cc-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></div>
          </div>
          <div className="mt-4 flex justify-end">
            <Button disabled={!from || !to || from > to} onClick={() => { setOpen(false); go(`from=${from}&to=${to}`); }}>Show</Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Daily / Weekly / Monthly switch (one pill slides between the choices)
// ---------------------------------------------------------------------------
export function Segmented<T extends string>({ value, options, onChange, id, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; id: string; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-grid auto-cols-fr grid-flow-col rounded-full bg-sunken p-0.5 text-xs font-medium">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={cn("relative min-h-8 rounded-full px-3 transition-colors", value === o.value ? "text-text" : "text-text-2 hover:text-text")}>
          {value === o.value && <m.span layoutId={id} className="absolute inset-0 rounded-full bg-surface shadow-[var(--shadow-card)]" transition={spring.snappy} />}
          <span className="relative">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Trend: one series per chart (sales, or collections), grouped by day/week/month.
// ---------------------------------------------------------------------------
export function TrendPanel({ series, metric, title, color, days }: { series: Point[]; metric: "sales" | "collections"; title: string; color: string; days: number }) {
  const [grain, setGrain] = useState<Grain>(defaultGrain(days));
  const data = useMemo(() => {
    // first and last day of each bucket inside the period, so a week reads "1–6 Dec"
    const map = new Map<string, { v: number; n: number; first: string; last: string }>();
    for (const p of series) {
      const k = bucketKey(p.d, grain);
      const cur = map.get(k) ?? { v: 0, n: 0, first: p.d, last: p.d };
      map.set(k, { v: cur.v + (metric === "sales" ? p.s : p.c), n: cur.n + (metric === "sales" ? p.n : p.p), first: cur.first, last: p.d });
    }
    const noun = metric === "sales" ? "invoice" : "payment";
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => ({
      label: grain === "week" ? weekLabel(x.first, x.last) : bucketLabel(k, grain), value: x.v, sub: `${x.n} ${noun}${x.n === 1 ? "" : "s"}`,
    }));
  }, [series, grain, metric]);
  return (
    <Card className="p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{title}</h3>
        <Segmented id={`grain-${metric}`} label="Group by" value={grain} onChange={setGrain}
          options={[{ value: "day", label: "Daily" }, { value: "week", label: "Weekly" }, { value: "month", label: "Monthly" }]} />
      </div>
      <m.div key={grain} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18 }}>
        <ColumnChart data={data} label={title} color={color} />
      </m.div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// A target bar: fills to the share achieved; at 100% it turns green and ticks.
// ---------------------------------------------------------------------------
export function TargetBar({ label, done, target, kind }: { label: string; done: number; target: number; kind: "sales" | "collections" }) {
  if (target <= 0) {
    return (
      <div className="text-xs text-text-2"><span className="font-medium text-text">{label}</span> · {inr(done, { decimals: false })} · no target set</div>
    );
  }
  const share = Math.min(done / target, 1);
  const hit = done >= target;
  const left = Math.max(target - done, 0);
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium text-text">{label}</span>
        <span className="tabular text-text-2">
          <span className="font-semibold text-text">{inr(done, { decimals: false })}</span> / {inr(target, { decimals: false })}
          <span className={cn("ml-1.5", hit ? "font-semibold text-emerald-700" : "")}>{Math.round((done / target) * 100)}%</span>
        </span>
      </div>
      <div className="relative h-2 rounded-full bg-sunken" role="progressbar" aria-label={`${label} ${kind}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
        <m.div className="h-2 rounded-full" style={{ background: hit ? "var(--green-600)" : kind === "sales" ? "var(--blue-600)" : "var(--amber-600)" }}
          initial={{ width: 0 }} animate={{ width: `${share * 100}%` }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }} />
      </div>
      <div className="mt-0.5 flex items-center gap-1 text-[11px] text-text-2">
        {hit ? <><SuccessCheck className="size-3.5 text-emerald-600" /><span className="font-medium text-emerald-700">Target achieved</span></> : <>{inr(left, { decimals: false })} to go</>}
      </div>
    </div>
  );
}

export function AsOf({ day }: { day: string }) {
  return <>{shortDate(day)}</>;
}
