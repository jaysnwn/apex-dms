import Link from "next/link";
import type { ReactNode } from "react";
import { Lightbulb, Minus, TrendingDown, TrendingUp } from "lucide-react";
import { inr } from "@/lib/format";
import { compareLabel, periodQuery, shortDate, type Period } from "@/lib/periods";
import type { SalesmanOption } from "@/lib/salesman";
import { Card, cn } from "@/components/ui";
import { Reveal } from "@/components/anim/reveal";
import { CountUp } from "@/components/anim/count-up";
import { DayChart, HeldCashButton, OfficeEntriesButton, TargetRing, TrendLine } from "./cards";
import { buckets, change, pct, type CommandData, type HeldPayment, type OfficeEntry, type Progress } from "./data-shapes";

const money = (n: number) => inr(n, { decimals: false });
const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const lift = "transition-[transform,box-shadow] duration-150 hover:-translate-y-0.5 hover:shadow-[var(--shadow-raised)]";

// The page for one period: two big totals, three small cards, the day-by-day
// chart and the salesmen. Pure layout: the page loads the figures.
export function CommandView({ data, period, today, progress, office, held, salesmen }: {
  data: CommandData; period: Period; today: string; progress: Map<string, Progress>;
  office: OfficeEntry[]; held: HeldPayment[]; salesmen: SalesmanOption[];
}) {
  const s = data.sales, c = data.collections;
  const key = `${period.from}-${period.to}`;
  const daysSoFar = Math.max(data.days_so_far, 1);
  const vs = compareLabel(period, data.prev_from);
  const query = periodQuery(period);
  const salesBars = buckets(data.series, data.days, today, "sales");
  const collBars = buckets(data.series, data.days, today, "collections");
  const oneDay = data.days === 1;

  const best = data.series.filter((p) => p.d <= today && p.s > 0).reduce<(typeof data.series)[number] | null>((b, p) => (!b || p.s > b.s ? p : b), null);
  const heldTotal = held.reduce((t, p) => t + p.amount, 0);

  const team = data.salesmen
    .filter((r) => r.id && (r.active || r.sales > 0 || r.collections > 0))
    .sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name));
  const officeRow = data.salesmen.find((r) => !r.id);

  return (
    <div className="space-y-5">
      {/* Sales and collections */}
      <Reveal className="grid gap-5 lg:grid-cols-2">
        <Hero
          name="Sales" color="var(--blue-600)" id={`cc-hs-${key}`} value={s.total} ch={change(s.total, s.prev.total)} vs={vs}
          meta={[plural(s.invoices, "invoice"), plural(s.customers, "shop"), !oneDay && `${money(s.total / daysSoFar)} a day`]}
          points={salesBars}
        />
        <Hero
          name="Collections" color="var(--amber-600)" id={`cc-hc-${key}`} value={c.total} ch={change(c.total, c.prev.total)} vs={vs}
          meta={[plural(c.payments, "payment"), plural(c.shops, "shop"), held.length > 0 && `${plural(held.length, "payment")} not yet handed in`]}
          points={collBars}
          extra={heldTotal > 0 && <HeldCashButton amount={heldTotal} payments={held} />}
        />
      </Reveal>

      {/* Breakdowns and highlights */}
      <Reveal className="grid gap-5 md:grid-cols-3">
        <SplitCard
          title="GST and non-GST" count={plural(s.invoices, "bill")}
          parts={[
            { label: `With GST · ${plural(s.gst.invoices, "bill")}`, value: s.gst.total, color: "var(--blue-600)" },
            { label: `Without GST · ${plural(s.nongst.invoices, "bill")}`, value: s.nongst.total, color: "var(--blue-200)" },
          ]}
          foot={[`To GST-registered shops (${s.b2b.shops})`, `${money(s.b2b.total)} of GST sales`]}
        />
        <SplitCard
          title="How shops paid" count={plural(c.payments, "payment")}
          parts={[
            { label: `Cash · ${share(c.cash, c.total)}`, value: c.cash, color: "var(--amber-600)" },
            { label: `UPI · ${share(c.upi, c.total)}`, value: c.upi, color: "var(--amber-200)" },
            ...(c.other > 0 ? [{ label: `Other · ${share(c.other, c.total)}`, value: c.other, color: "var(--neutral-300)" }] : []),
          ]}
          foot={["Paid against GST bills", money(c.gst)]}
        />
        <Card className={cn("flex h-full flex-col gap-4 p-5 sm:p-6", lift)}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-text">Highlights</h2>
            <Lightbulb className="size-5 text-text-3" aria-hidden />
          </div>
          <dl className="space-y-2.5 text-sm">
            {!oneDay && <Line label="Best day" value={best ? `${shortDate(best.d).slice(0, -5)} · ${money(best.s)}` : "No sales yet"} />}
            <Line label="Returns" value={s.returns_count ? `${money(s.returns)} · ${plural(s.returns_count, "note")}` : "None"} />
            <Line label="Average bill" value={s.invoices ? money(s.total / s.invoices) : "—"} />
          </dl>
          <div className="mt-auto">
            {office.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[var(--radius-control)] bg-amber-50 px-4 py-2.5">
                <span className="tabular whitespace-nowrap text-[13px] font-medium text-amber-900">Office entries to assign · {office.length}</span>
                <OfficeEntriesButton entries={office} salesmen={salesmen} variant="button" />
              </div>
            ) : (
              <p className="rounded-[var(--radius-control)] bg-sunken px-4 py-2.5 text-[13px] text-text-2">Every entry counts for a salesman</p>
            )}
          </div>
        </Card>
      </Reveal>

      {/* Day by day and the salesmen */}
      <div className="grid gap-5 lg:grid-cols-12">
        {!oneDay && (
          <Card className="rise p-5 sm:p-6 lg:col-span-7">
            <DayChart sales={salesBars} collections={collBars} />
          </Card>
        )}
        <Card className={cn("rise flex flex-col p-5 sm:p-6", oneDay ? "lg:col-span-12" : "lg:col-span-5")}>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="font-semibold text-text">Salesmen</h2>
            <span className="text-xs text-text-2">Sales · ring = month target</span>
          </div>
          {team.length === 0 ? <p className="py-6 text-center text-sm text-text-2">No salesmen yet.</p> : (
            <ul className={cn("divide-y divide-line", oneDay && "lg:grid lg:grid-cols-2 lg:gap-x-8 lg:divide-y-0")}>
              {team.map((r, i) => {
                const m = progress.get(r.id!)?.monthly;
                return (
                  <li key={r.id}>
                    <Link href={`/command/salesman/${r.id}?${query}`} className="-mx-2 flex items-center gap-3 rounded-[var(--radius-control)] px-2 py-3 transition-colors hover:bg-sunken">
                      <span className="tabular grid size-6 shrink-0 place-items-center rounded-full bg-sunken text-[11px] font-semibold text-text-2" aria-label={r.sales > 0 ? `Place ${i + 1}` : "No place yet"}>{r.sales > 0 ? i + 1 : "–"}</span>
                      <Initials name={r.name} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-text">{r.name}</span>
                        <span className="tabular block truncate text-xs text-text-2">{plural(r.invoices, "bill")} · collected {money(r.collections)}</span>
                      </span>
                      <span className="tabular shrink-0 font-semibold text-text">{money(r.sales)}</span>
                      <TargetRing pct={m ? pct(m.sales, m.sales_target) : null} />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          {officeRow && (officeRow.sales > 0 || officeRow.collections > 0) && (
            <div className="mt-auto flex items-center justify-between gap-3 border-t border-line pt-3">
              <span className="tabular text-[13px] text-text-2">Office (no salesman): {money(officeRow.sales)} sales{officeRow.collections > 0 ? ` · ${money(officeRow.collections)} collected` : ""}</span>
              {office.length > 0 && <OfficeEntriesButton entries={office} salesmen={salesmen} variant="link" />}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function Hero({ name, color, id, value, ch, vs, meta, points, extra }: {
  name: string; color: string; id: string; value: number; ch: number | null; vs: string;
  meta: (string | false)[]; points: ReturnType<typeof buckets>; extra?: ReactNode;
}) {
  return (
    <Card className={cn("flex h-full flex-col p-5 sm:p-6", lift)}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold text-text"><span className="size-2.5 rounded-full" style={{ background: color }} aria-hidden />{name}</h2>
        <ChangeBadge ch={ch} vs={vs} />
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <CountUp id={id} value={value} format="inr" className="tabular text-[34px] leading-[1.15] font-semibold tracking-[-0.03em] text-text sm:text-[40px]" />
        {extra}
      </div>
      <p className="tabular mt-1 text-sm text-text-2">{meta.filter(Boolean).join(" · ")}</p>
      <div className="mt-auto pt-2"><TrendLine points={points} color={color} label={name} /></div>
    </Card>
  );
}

function ChangeBadge({ ch, vs }: { ch: number | null; vs: string }) {
  if (ch === null) return <span className="rounded-full bg-sunken px-2.5 py-1 text-xs font-medium text-text-2">Nothing before to compare</span>;
  const Icon = ch > 0 ? TrendingUp : ch < 0 ? TrendingDown : Minus;
  return (
    <span className={cn("tabular inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold",
      ch > 0 ? "bg-emerald-50 text-emerald-800" : ch < 0 ? "bg-red-50 text-red-800" : "bg-sunken text-text-2")}>
      <Icon className="size-3.5" aria-hidden />{ch === 0 ? `Same ${vs.replace(/^vs /, "as ")}` : `${Math.abs(ch)}% ${vs}`}
    </span>
  );
}

function SplitCard({ title, count, parts, foot }: { title: string; count: string; parts: { label: string; value: number; color: string }[]; foot: [string, string] }) {
  const total = parts.reduce((t, p) => t + p.value, 0);
  return (
    <Card className={cn("flex h-full flex-col gap-4 p-5 sm:p-6", lift)}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold text-text">{title}</h2>
        <span className="tabular text-xs text-text-2">{count}</span>
      </div>
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-sunken" aria-hidden>
        {total > 0 && parts.filter((p) => p.value > 0).map((p) => (
          <div key={p.label} className="grow-x h-full rounded-full" style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />
        ))}
      </div>
      <dl className="space-y-2.5 text-sm">
        {parts.map((p) => (
          <div key={p.label} className="flex items-center justify-between gap-3">
            <dt className="flex min-w-0 items-center gap-2 text-text"><span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: p.color }} aria-hidden /><span className="truncate">{p.label}</span></dt>
            <dd className="tabular shrink-0 font-semibold text-text">{money(p.value)}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-[var(--radius-control)] bg-sunken px-4 py-2.5 text-[13px]">
        <span className="whitespace-nowrap text-text-2">{foot[0]}</span>
        <span className="tabular whitespace-nowrap font-medium text-text">{foot[1]}</span>
      </div>
    </Card>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-text-2">{label}</dt>
      <dd className="tabular font-semibold text-text">{value}</dd>
    </div>
  );
}

function Initials({ name }: { name: string }) {
  const t = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
  return <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-soft text-[13px] font-semibold text-primary-text" aria-hidden>{t || "?"}</span>;
}

function share(part: number, total: number) {
  return total > 0 ? `${Math.round((part / total) * 100)}%` : "0%";
}
