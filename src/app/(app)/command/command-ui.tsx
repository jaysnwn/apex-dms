"use client";

import Link from "next/link";
import { createContext, useContext, useMemo, useState, useTransition, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import * as m from "motion/react-m";
import { ChevronRight, Medal, Trophy } from "lucide-react";
import { Button, Card, Input, Select, cn } from "@/components/ui";
import { ColumnChart } from "@/components/charts";
import { SuccessCheck } from "@/components/anim/success-check";
import { inr } from "@/lib/format";
import { spring } from "@/lib/motion";
import { PRESETS, bucketKey, bucketLabel, defaultGrain, shortDate, weekLabel, type Grain, type Period } from "@/lib/periods";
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

type CustomMode = "range" | "day" | "month" | "year";

export function PeriodFilter({ period, today, fyYears }: { period: Period; today: string; fyYears: number[] }) {
  const { go, pending } = useContext(Pending);
  const custom = !PRESETS.some((p) => p.key === period.preset);
  const [open, setOpen] = useState(custom);
  const [mode, setMode] = useState<CustomMode>(period.preset === "day" ? "day" : period.preset === "month" ? "month" : period.preset === "year" ? "year" : "range");
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  const [day, setDay] = useState(period.preset === "day" ? period.from : today);
  const [month, setMonth] = useState(period.from.slice(0, 7));
  const [year, setYear] = useState(period.preset === "year" ? period.from.slice(0, 4) : String(fyYears[0]));

  function apply() {
    if (mode === "range") return from && to && from <= to && go(`from=${from}&to=${to}`);
    if (mode === "day") return day && go(`day=${day}`);
    if (mode === "month") return month && go(`month=${month}`);
    return go(`year=${year}`);
  }

  return (
    <div className="space-y-3">
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="group" aria-label="Period">
        {PRESETS.map((p) => {
          const on = period.preset === p.key;
          return (
            <button key={p.key} type="button" aria-pressed={on} onClick={() => { setOpen(false); go(`p=${p.key}`); }}
              className={cn("relative inline-flex h-8 shrink-0 items-center rounded-full border px-3 text-[13px] font-medium whitespace-nowrap transition-colors",
                on ? "border-transparent text-primary-text" : "border-line bg-surface text-text-2 hover:border-field/60 hover:text-text")}>
              {on && <m.span layoutId="cc-period" className="absolute inset-0 -z-0 rounded-full bg-primary-soft" transition={spring.snappy} />}
              <span className="relative">{p.label}</span>
            </button>
          );
        })}
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
          className={cn("relative inline-flex h-8 shrink-0 items-center rounded-full border px-3 text-[13px] font-medium whitespace-nowrap transition-colors",
            custom ? "border-transparent bg-primary-soft text-primary-text" : "border-line bg-surface text-text-2 hover:border-field/60 hover:text-text")}>
          {custom ? period.label : "Choose dates…"}
        </button>
      </div>
      {open && (
        <m.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.16 }}>
          <Card className="flex flex-wrap items-end gap-2 p-3">
            <div className="w-44">
              <label htmlFor="cc-mode" className="mb-1 block text-xs text-text-2">Show</label>
              <Select id="cc-mode" value={mode} onChange={(e) => setMode(e.target.value as CustomMode)}>
                <option value="range">From – to</option>
                <option value="day">One day</option>
                <option value="month">One month</option>
                <option value="year">One financial year</option>
              </Select>
            </div>
            {mode === "range" && (
              <>
                <div><label htmlFor="cc-from" className="mb-1 block text-xs text-text-2">From</label><Input id="cc-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></div>
                <div><label htmlFor="cc-to" className="mb-1 block text-xs text-text-2">To</label><Input id="cc-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></div>
              </>
            )}
            {mode === "day" && <div><label htmlFor="cc-day" className="mb-1 block text-xs text-text-2">Day</label><Input id="cc-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} /></div>}
            {mode === "month" && <div><label htmlFor="cc-month" className="mb-1 block text-xs text-text-2">Month</label><Input id="cc-month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></div>}
            {mode === "year" && (
              <div className="w-44">
                <label htmlFor="cc-year" className="mb-1 block text-xs text-text-2">Financial year</label>
                <Select id="cc-year" value={year} onChange={(e) => setYear(e.target.value)}>
                  {fyYears.map((y) => <option key={y} value={y}>FY {y}-{String((y + 1) % 100).padStart(2, "0")}</option>)}
                </Select>
              </div>
            )}
            <Button onClick={apply} disabled={pending || (mode === "range" && (!from || !to || from > to))}>{pending ? "Loading…" : "Show"}</Button>
          </Card>
        </m.div>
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
// Leaderboards. Rows move to their new place when the order changes.
// ---------------------------------------------------------------------------
export type BoardRow = {
  id: string | null; name: string; sales: number; collections: number; invoices: number; customers: number;
  avgInvoice: number; avgDaily: number; targetPct: number | null; collTargetPct: number | null;
};
type SortKey = "sales" | "collections" | "invoices" | "target";

const PLACES = ["1st", "2nd", "3rd"];
function Place({ i, none }: { i: number; none?: boolean }) {
  if (none) return <span className="w-8 text-center text-sm text-text-3" aria-label="No place yet">–</span>;
  if (i > 2) return <span className="tabular w-8 text-center text-sm text-text-2">{i + 1}</span>;
  const Icon = i === 0 ? Trophy : Medal;
  return (
    <span className={cn("inline-flex w-8 flex-col items-center text-[10px] font-semibold", i === 0 ? "text-amber-700" : "text-text-2")} title={`${PLACES[i]} place`}>
      <Icon className="size-4" aria-hidden />{PLACES[i]}
    </span>
  );
}
function Initials({ name }: { name: string }) {
  const t = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
  return <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft text-[13px] font-semibold text-primary-text" aria-hidden>{t || "?"}</span>;
}

export function Leaderboards({ rows, office, query }: { rows: BoardRow[]; office: BoardRow | null; query: string }) {
  const [board, setBoard] = useState<"sales" | "collections">("sales");
  const [sort, setSort] = useState<SortKey>("sales");
  const key: SortKey = sort === "sales" || sort === "collections" ? board : sort;
  const val = (r: BoardRow) => (key === "sales" ? r.sales : key === "collections" ? r.collections : key === "invoices" ? r.invoices : (board === "sales" ? r.targetPct : r.collTargetPct) ?? -1);
  const sorted = [...rows].sort((a, b) => val(b) - val(a) || a.name.localeCompare(b.name));
  const main = (r: BoardRow) => (board === "sales" ? r.sales : r.collections);
  const max = Math.max(...rows.map(main), 1);
  return (
    <Card className="p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Segmented id="cc-board" label="Leaderboard" value={board} onChange={(v) => { setBoard(v); if (sort === "sales" || sort === "collections") setSort(v); }}
          options={[{ value: "sales", label: "Sales leaderboard" }, { value: "collections", label: "Collection leaderboard" }]} />
        <div className="flex items-center gap-2">
          <label htmlFor="cc-sort" className="text-xs text-text-2">Sort by</label>
          <Select id="cc-sort" value={key === board ? board : sort} onChange={(e) => setSort(e.target.value as SortKey)} className="h-8 w-auto text-[13px]">
            <option value={board}>{board === "sales" ? "Highest sales" : "Highest collections"}</option>
            <option value="invoices">Most invoices</option>
            <option value="target">Best target achievement</option>
            {board === "sales" ? <option value="collections">Highest collections</option> : <option value="sales">Highest sales</option>}
          </Select>
        </div>
      </div>
      {rows.length === 0 ? <p className="py-6 text-center text-sm text-text-2">No salesmen yet.</p> : (
        <ul className="space-y-1">
          {sorted.map((r, i) => {
            const tp = board === "sales" ? r.targetPct : r.collTargetPct;
            return (
              <m.li key={r.id ?? "office"} layout transition={spring.snappy}>
                <Link href={`/command/salesman/${r.id}?${query}`} className="group flex items-center gap-3 rounded-[var(--radius-control)] px-2 py-2.5 transition-colors hover:bg-sunken">
                  <Place i={i} none={main(r) <= 0} />
                  <Initials name={r.name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-medium text-text">{r.name}</span>
                      <span className="tabular shrink-0 font-semibold text-text">{inr(main(r), { decimals: false })}</span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-full bg-sunken">
                      <div className="grow-x h-1.5 rounded-full" style={{ width: `${(main(r) / max) * 100}%`, background: board === "sales" ? "var(--blue-600)" : "var(--amber-600)" }} />
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-text-2">
                      <span>{r.invoices} invoice{r.invoices === 1 ? "" : "s"}</span>
                      <span>{r.customers} shop{r.customers === 1 ? "" : "s"} billed</span>
                      <span>avg bill {inr(r.avgInvoice, { decimals: false })}</span>
                      <span>{inr(r.avgDaily, { decimals: false })}/day</span>
                      {board === "sales" ? <span>collected {inr(r.collections, { decimals: false })}</span> : <span>sold {inr(r.sales, { decimals: false })}</span>}
                      {tp !== null && <span className={cn(tp >= 100 && "font-medium text-emerald-700")}>{tp}% of monthly target</span>}
                    </div>
                  </div>
                  <ChevronRight className="size-4 shrink-0 text-text-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
                </Link>
              </m.li>
            );
          })}
        </ul>
      )}
      {office && (office.sales > 0 || office.collections > 0) && (
        <p className="mt-3 border-t border-line pt-3 text-xs text-text-2">
          Office (no salesman): sales {inr(office.sales, { decimals: false })} · collections {inr(office.collections, { decimals: false })}.{" "}
          <Link href="/payments/office" className="text-primary-text hover:underline">Assign office entries</Link>
        </p>
      )}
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
