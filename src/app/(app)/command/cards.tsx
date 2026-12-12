"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import * as m from "motion/react-m";
import { ChevronRight, Wallet } from "lucide-react";
import { toast as notify } from "sonner";
import { Button, cn } from "@/components/ui";
import { ColumnChart } from "@/components/charts";
import { Dialog } from "@/components/dialog";
import { EmptyState } from "@/components/empty-state";
import { SalesmanField } from "@/components/salesman-field";
import { usePrefs } from "@/components/prefs-provider";
import { OFFICE, type SalesmanOption } from "@/lib/salesman";
import { date, inr } from "@/lib/format";
import { setSalesSalesman } from "../payments/actions";
import { Segmented } from "./command-ui";
import type { Bar, HeldPayment, OfficeEntry } from "./data-shapes";

const money = (n: number) => inr(n, { decimals: false });

// ---------------------------------------------------------------------------
// The trend under a big total: a smooth line that draws itself in once. Hover
// or tap shows a point; otherwise the latest point is shown.
// ---------------------------------------------------------------------------
export function TrendLine({ points, color, label }: { points: Bar[]; color: string; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const lineRef = useRef<SVGPathElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const { reduced } = usePrefs();
  const W = 560, H = 88, padY = 10;
  const max = Math.max(...points.map((p) => p.value), 1);
  const xy = points.map((p, i) => [(i / Math.max(points.length - 1, 1)) * W, H - padY - (p.value / max) * (H - padY * 2)] as const);
  let d = xy.length ? `M${xy[0][0]},${xy[0][1]}` : "";
  for (let i = 1; i < xy.length; i++) {
    const cx = (xy[i - 1][0] + xy[i][0]) / 2;
    d += ` C${cx},${xy[i - 1][1]} ${cx},${xy[i][1]} ${xy[i][0]},${xy[i][1]}`;
  }
  const area = `${d} L${W},${H} L0,${H} Z`;

  useEffect(() => {
    const el = lineRef.current;
    if (!el || reduced || points.length < 2) return;
    let anim: { revert: () => void } | null = null;
    let cancelled = false;
    (async () => {
      const { animate, svg } = await import("animejs");
      if (cancelled) return;
      anim = animate(svg.createDrawable(el), { draw: ["0 0", "0 1"], duration: 750, delay: 120, ease: "outExpo" });
    })();
    return () => {
      cancelled = true;
      anim?.revert();
    };
  }, [reduced, d, points.length]);

  if (points.length < 2) return null;
  const shown = hover ?? points.length - 1;
  const [sx, sy] = xy[shown];
  function pick(clientX: number) {
    const box = boxRef.current?.getBoundingClientRect();
    if (!box) return;
    const i = Math.round(((clientX - box.left) / box.width) * (points.length - 1));
    setHover(Math.min(Math.max(i, 0), points.length - 1));
  }

  return (
    <div className="relative mt-2">
      <div className="mb-1 flex justify-end">
        <span className="tabular rounded-full bg-sunken px-2.5 py-0.5 text-xs font-medium text-text">
          {points[shown].label} · {money(points[shown].value)}
        </span>
      </div>
      <div ref={boxRef} className="relative h-[88px] touch-pan-y" onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)} onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" role="img" aria-label={`${label} by ${points.length > 13 ? "day" : "period"}`}>
          <defs>
            <linearGradient id={`fill-${label}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.16} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <path d={area} fill={`url(#fill-${label})`} />
          <path ref={lineRef} d={d} fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {hover !== null && <line x1={sx} x2={sx} y1={0} y2={H} stroke={color} strokeOpacity={0.35} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
        </svg>
        <span className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface" style={{ left: `${(sx / W) * 100}%`, top: `${(sy / H) * 100}%`, background: color }}>
          {hover === null && <span className="absolute inset-[-3px] animate-ping rounded-full opacity-40 motion-reduce:hidden" style={{ background: color }} />}
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Day by day: one chart, Sales or Collections (never both on one axis).
// ---------------------------------------------------------------------------
export function DayChart({ sales, collections }: { sales: Bar[]; collections: Bar[] }) {
  const [metric, setMetric] = useState<"sales" | "collections">("sales");
  return (
    <>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-text">Day by day</h2>
          <p className="text-xs text-text-2">Tap a bar to see its total</p>
        </div>
        <Segmented id="cc-day-metric" label="Show" value={metric} onChange={setMetric}
          options={[{ value: "sales", label: "Sales" }, { value: "collections", label: "Collections" }]} />
      </div>
      <m.div key={metric} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18 }}>
        <ColumnChart data={metric === "sales" ? sales : collections} height={220} label={metric === "sales" ? "Sales" : "Collections"} color={metric === "sales" ? "var(--blue-600)" : "var(--amber-600)"} />
      </m.div>
    </>
  );
}

// ---------------------------------------------------------------------------
// A salesman's month target as a ring; green once reached.
// ---------------------------------------------------------------------------
export function TargetRing({ pct }: { pct: number | null }) {
  const C = 2 * Math.PI * 18;
  if (pct === null) return <span className="w-11 text-center text-[11px] leading-tight text-text-3">No target</span>;
  const share = Math.min(pct, 100) / 100;
  const hit = pct >= 100;
  return (
    <span className="relative grid size-11 shrink-0 place-items-center" role="img" aria-label={`${pct}% of month target`}>
      <svg viewBox="0 0 44 44" className="absolute inset-0 size-11 -rotate-90" aria-hidden>
        <circle cx="22" cy="22" r="18" fill="none" stroke="var(--sunken)" strokeWidth={4} />
        <m.circle cx="22" cy="22" r="18" fill="none" stroke={hit ? "var(--green-600)" : "var(--blue-600)"} strokeWidth={4} strokeLinecap="round"
          strokeDasharray={C} initial={{ strokeDashoffset: C }} animate={{ strokeDashoffset: C * (1 - share) }} transition={{ duration: 0.75, delay: 0.15, ease: [0.22, 1, 0.36, 1] }} />
      </svg>
      <span className="tabular relative text-[11px] font-semibold text-text">{pct}%</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// "₹6,500 still with salesmen": opens the payments not yet handed in.
// ---------------------------------------------------------------------------
export function HeldCashButton({ amount, payments }: { amount: number; payments: HeldPayment[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="tabular inline-flex min-h-9 items-center gap-1.5 rounded-full bg-amber-50 px-3 text-[13px] font-medium text-amber-900 transition-[transform,background-color] hover:bg-amber-100 active:scale-[0.97]">
        <Wallet className="size-4" aria-hidden />{money(amount)} still with salesmen<ChevronRight className="size-4" aria-hidden />
      </button>
      {open && (
        <Dialog title="Cash still with salesmen" onClose={() => setOpen(false)}>
          <p className="mb-4 text-sm text-text-2">{payments.length} payment{payments.length === 1 ? "" : "s"} · {money(amount)} not yet handed in</p>
          <ul className="space-y-2">
            {payments.map((p) => (
              <li key={p.id}>
                <Link href={`/payments/${p.id}`} className="flex items-center justify-between gap-3 rounded-[var(--radius-control)] bg-sunken px-4 py-3 transition-colors hover:bg-sunken/70">
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-text">{p.salesman}</span>
                    <span className="block truncate text-xs text-text-2">{p.shop} · {p.method === "upi" ? "UPI" : p.method === "cash" ? "Cash" : p.method} · {date(p.date)}</span>
                  </span>
                  <span className="tabular shrink-0 font-semibold text-amber-800">{money(p.amount)}</span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex justify-end"><Link href="/payments/verify" className="text-sm font-medium text-primary-text hover:underline">Verify collections</Link></div>
        </Dialog>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Office entries: put each in a salesman's target without leaving the page.
// ---------------------------------------------------------------------------
const REASON = "Entered by the office for the salesman";

export function OfficeEntriesButton({ entries, salesmen, variant }: { entries: OfficeEntry[]; salesmen: SalesmanOption[]; variant: "button" | "link" }) {
  const [open, setOpen] = useState(false);
  const total = useMemo(() => entries.reduce((t, e) => t + e.amount, 0), [entries]);
  return (
    <>
      {variant === "button" ? (
        <Button size="sm" onClick={() => setOpen(true)}>Assign</Button>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="min-h-9 text-sm font-medium text-primary-text hover:underline">Assign</button>
      )}
      {open && (
        <Dialog title="Assign office entries" onClose={() => setOpen(false)}>
          {entries.length === 0 ? (
            <EmptyState art="check" title="Nothing to assign">Every order and payment in this period counts for a salesman.</EmptyState>
          ) : (
            <>
              <p className="mb-4 text-sm text-text-2">{entries.length} entr{entries.length === 1 ? "y" : "ies"} · {money(total)} · choose whose target each one counts in</p>
              <ul className="space-y-2">{entries.map((e) => <EntryRow key={`${e.kind}-${e.id}`} e={e} salesmen={salesmen} />)}</ul>
            </>
          )}
          <div className="mt-4 flex justify-end"><Link href="/payments/office" className="text-sm font-medium text-primary-text hover:underline">Open office entries</Link></div>
        </Dialog>
      )}
    </>
  );
}

function EntryRow({ e, salesmen }: { e: OfficeEntry; salesmen: SalesmanOption[] }) {
  const router = useRouter();
  const [value, setValue] = useState(e.suggested ?? salesmen[0]?.id ?? OFFICE);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <li className={cn("rounded-[var(--radius-control)] bg-sunken p-4 transition-opacity", done && "opacity-60")}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block truncate font-medium text-text">{e.shop_name}</span>
          <span className="block text-xs text-text-2">
            <Link href={e.kind === "payment" ? `/payments/${e.id}` : `/sales/orders/${e.id}`} className="font-mono hover:underline">{e.doc_no}</Link> · {e.kind === "payment" ? "Payment" : e.status === "quotation" ? "Quotation" : "Invoice"} · {date(e.doc_date)}
          </span>
        </span>
        <span className="tabular shrink-0 font-semibold text-text">{money(e.amount)}</span>
      </div>
      {done ? (
        <p className="text-sm font-medium text-emerald-700">Now counts for {done}</p>
      ) : (
        <div className="flex items-center gap-2">
          <SalesmanField id={`cc-oe-${e.id}`} value={value} onChange={setValue} salesmen={salesmen} canChoose className="h-9 min-w-0 flex-1 text-[13px]" />
          <Button size="sm" disabled={pending || value === OFFICE} onClick={() => start(async () => {
            const res = await setSalesSalesman(e.kind, e.id, value, REASON);
            if (res.error) { notify.error(res.error); return; }
            const name = salesmen.find((s) => s.id === value)?.name ?? "the salesman";
            setDone(name);
            notify.success(`${e.doc_no} now counts for ${name}`);
            router.refresh();
          })}>{pending ? "Saving…" : "Save"}</Button>
        </div>
      )}
    </li>
  );
}

