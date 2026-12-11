import type { Metadata } from "next";
import Link from "next/link";
import { BadgeCheck, Banknote, Building2, FileText, Info, QrCode, Receipt, TrendingDown, TrendingUp, type LucideIcon } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { inr, time } from "@/lib/format";
import { todayIST } from "@/lib/gst";
import { periodFrom, periodQuery, previousLabel, shortDate, type Period } from "@/lib/periods";
import { Alert, Badge, Card, PageHeader, cn } from "@/components/ui";
import { KpiTile } from "@/components/kpi";
import { StatCard } from "@/components/stat-card";
import { Reveal } from "@/components/anim/reveal";
import { CommandArea, Figures, Leaderboards, PeriodFilter, TargetBar, TrendPanel, type BoardRow } from "./command-ui";
import { change, loadCommand, loadProgress, motivation, pct, type CommandData, type SalesmanRow } from "./data";

export const metadata: Metadata = { title: "Command Center" };

// Sales & Collections Command Center: one period (the filter at the top) drives
// every figure. All totals are added up in the database (command_center, 0051).
export default async function CommandCenterPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireRole("super_admin", "manager");
  const sp = await searchParams;
  const today = todayIST();
  const period = periodFrom(sp, today);
  const fy = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) >= 4 ? 0 : 1);
  const fyYears = [fy, fy - 1, fy - 2, fy - 3];

  const { data, error } = await loadCommand(period.from, period.to);

  return (
    <CommandArea>
      <PageHeader
        title="Sales & Collections Command Center"
        description={`${period.label} · ${period.from === period.to ? shortDate(period.from) : `${shortDate(period.from)} – ${shortDate(period.to)}`}`}
        actions={data ? <span className="self-end text-xs text-text-2">Updated {time(data.generated_at)}</span> : undefined}
      />
      <div className="mb-6">
        <PeriodFilter period={period} today={today} fyYears={fyYears} />
      </div>
      {error || !data ? (
        <Alert>{error ?? "Could not load the figures."}</Alert>
      ) : (
        <Figures>
          <Body data={data} period={period} today={today} />
        </Figures>
      )}
    </CommandArea>
  );
}

async function Body({ data, period, today }: { data: CommandData; period: Period; today: string }) {
  const s = data.sales, c = data.collections;
  const key = `${period.from}-${period.to}`;
  const daysSoFar = Math.max(data.days_so_far, 1);
  const prev = previousLabel(period);
  const salesChange = change(s.total, s.prev.total);
  const collChange = change(c.total, c.prev.total);

  // best / weakest day of the period so far
  const past = data.series.filter((p) => p.d <= today);
  const withSales = past.filter((p) => p.s > 0);
  const best = withSales.reduce<(typeof past)[number] | null>((b, p) => (!b || p.s > b.s ? p : b), null);
  const worst = withSales.length > 1 ? withSales.reduce<(typeof past)[number] | null>((b, p) => (!b || p.s < b.s ? p : b), null) : null;
  const bestColl = past.filter((p) => p.c > 0).reduce<(typeof past)[number] | null>((b, p) => (!b || p.c > b.c ? p : b), null);

  // targets as of the period's last day (or today, if the period runs on)
  const asOf = period.to < today ? period.to : today;
  const team = data.salesmen.filter((r) => r.id && r.active);
  const progress = await loadProgress(team.map((r) => r.id!), asOf);

  const board: BoardRow[] = data.salesmen.filter((r) => r.id).map((r) => toBoard(r, daysSoFar, progress.get(r.id!)?.monthly));
  const officeRow = data.salesmen.find((r) => !r.id);
  const office = officeRow ? toBoard(officeRow, daysSoFar) : null;
  const leader = [...board].sort((a, b) => b.sales - a.sales)[0];
  const query = periodQuery(period);

  return (
    <div className="space-y-8">
      {/* 1 · Sales overview */}
      <section aria-labelledby="cc-sales" className="space-y-3">
        <SectionTitle id="cc-sales" title="Sales" note="Invoice totals with GST · cancelled bills and old-system balances left out" />
        <Reveal className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <KpiTile id={`cc-s-${key}`} label="Total sales" value={s.total} full={inr(s.total)} sub={trendText(salesChange, prev)} trend={data.series.map((p) => p.s)} />
          <KpiTile id={`cc-sn-${key}`} label="Sales invoices" format="int" value={s.invoices} full={String(s.invoices)} sub={`${s.customers} shop${s.customers === 1 ? "" : "s"} billed`} />
          <KpiTile id={`cc-sa-${key}`} label="Average invoice" value={s.invoices ? s.total / s.invoices : 0} full={inr(s.invoices ? s.total / s.invoices : 0)} sub={`${inr(s.total / daysSoFar, { decimals: false })} a day on average`} />
          <KpiTile id={`cc-sr-${key}`} label="Returns" value={s.returns} full={inr(s.returns)} sub={s.returns_count ? `${s.returns_count} credit note${s.returns_count === 1 ? "" : "s"} · net ${inr(s.total - s.returns, { decimals: false })}` : "No returns"} />
        </Reveal>

        {/* 2 · Three sales categories */}
        <div className="grid gap-3 lg:grid-cols-3">
          <CategoryCard title="Sales with GST" tag="A" icon={Receipt} amount={s.gst.total} rows={[
            ["Invoices", String(s.gst.invoices)],
            ["GST charged", inr(s.gst.tax)],
            ["Average invoice", inr(s.gst.invoices ? s.gst.total / s.gst.invoices : 0, { decimals: false })],
          ]} />
          <CategoryCard title="Sales without GST" tag="B" icon={FileText} amount={s.nongst.total} rows={[
            ["Invoices", String(s.nongst.invoices)],
            ["Average invoice", inr(s.nongst.invoices ? s.nongst.total / s.nongst.invoices : 0, { decimals: false })],
          ]} />
          <CategoryCard title="GST sales to GST-registered shops" tag="C" icon={Building2} amount={s.b2b.total} subset rows={[
            ["Invoices", String(s.b2b.invoices)],
            ["GST-registered shops billed", String(s.b2b.shops)],
            ["GST charged", inr(s.b2b.tax)],
          ]} />
        </div>
        <p className="flex items-start gap-1.5 text-xs text-text-2"><Info className="mt-px size-3.5 shrink-0" aria-hidden />A + B = total sales. C is the part of A billed to shops whose GST number is on the invoice; it is not added again.</p>
      </section>

      {/* 3 · Sales trend */}
      <section aria-labelledby="cc-strend" className="space-y-3">
        <h2 id="cc-strend" className="sr-only">Sales trend</h2>
        <TrendPanel series={data.series} metric="sales" title="Sales trend" color="var(--blue-600)" days={data.days} />
        <Card className="grid grid-cols-2 gap-1 p-1.5 sm:grid-cols-3 lg:grid-cols-6">
          <Mini label="Compared with before" value={salesChange === null ? "—" : `${salesChange > 0 ? "+" : ""}${salesChange}%`} hint={`${inr(s.prev.total, { decimals: false })} ${prev}`} up={salesChange} />
          <Mini label="Best day" value={best ? inr(best.s, { decimals: false }) : "—"} hint={best ? `${shortDate(best.d)} · ${best.n} invoices` : "no sales yet"} />
          <Mini label="Lowest day with sales" value={worst ? inr(worst.s, { decimals: false }) : "—"} hint={worst ? shortDate(worst.d) : "—"} />
          <Mini label="Average a day" value={inr(s.total / daysSoFar, { decimals: false })} hint={`over ${daysSoFar} day${daysSoFar === 1 ? "" : "s"}`} />
          <Mini label="Active customers" value={String(s.customers)} hint="shops billed" />
          <Mini label="Invoices" value={String(s.invoices)} hint={`${s.prev.invoices} ${prev}`} />
        </Card>
      </section>

      {/* 4 · Collections */}
      <section aria-labelledby="cc-coll" className="space-y-3">
        <SectionTitle id="cc-coll" title="Collections" note="Money received (cash and UPI), by payment date · cancelled payments left out" />
        <Reveal className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <div className="col-span-2 lg:col-span-1">
            <KpiTile id={`cc-c-${key}`} label="Total collection" value={c.total} full={inr(c.total)} sub={trendText(collChange, prev)} trend={data.series.map((p) => p.c)} />
          </div>
          <StatCard label="Cash" value={inr(c.cash, { decimals: false })} icon={Banknote} hint={share(c.cash, c.total)} />
          <StatCard label="UPI" value={inr(c.upi, { decimals: false })} icon={QrCode} hint={share(c.upi, c.total)} />
          <StatCard label="Payments received" value={String(c.payments)} icon={BadgeCheck} hint={`from ${c.shops} shop${c.shops === 1 ? "" : "s"}`} />
          <StatCard label="Average a day" value={inr(c.total / daysSoFar, { decimals: false })} icon={TrendingUp} hint={bestColl ? `best ${shortDate(bestColl.d)}: ${inr(bestColl.c, { decimals: false })}` : undefined} />
        </Reveal>
        {c.other > 0 && <p className="text-xs text-text-2">Also {inr(c.other, { decimals: false })} by other methods (from before cash/UPI only).</p>}
        {c.unverified > 0 && (
          <p className="text-xs text-text-2">{inr(c.unverified, { decimals: false })} of this is still with salesmen, not yet verified. <Link href="/payments/verify" className="text-primary-text hover:underline">Verify collections</Link></p>
        )}

        <div className="grid gap-3 lg:grid-cols-[1fr_340px]">
          <TrendPanel series={data.series} metric="collections" title="Collection trend" color="var(--amber-600)" days={data.days} />
          <Card className="p-5">
            <h3 className="mb-1 font-semibold">What the money paid</h3>
            <p className="mb-4 text-xs text-text-2">By the bills each payment was applied to. A payment over several bills is split by the amount applied to each.</p>
            <SplitRow label="GST bills" value={c.gst} total={c.total} color="var(--blue-600)" />
            <SplitRow label="of which GST-registered shops" value={c.b2b} total={c.total} color="var(--blue-400)" indent />
            <SplitRow label="Non-GST bills" value={c.nongst} total={c.total} color="var(--amber-600)" />
            <SplitRow label="Not applied to a bill (advance or given back)" value={c.not_applied} total={c.total} color="var(--neutral-500)" />
          </Card>
        </div>
      </section>

      {/* 6–7 · Leaderboards */}
      <section aria-labelledby="cc-team" className="space-y-3">
        <SectionTitle id="cc-team" title="Salesman performance" note="Sales: the order's salesman · collections: the salesman each payment counts for" />
        <Leaderboards rows={board} office={office} query={query} />
      </section>

      {/* 8 · Targets */}
      <section aria-labelledby="cc-targets" className="space-y-3">
        <SectionTitle id="cc-targets" title="Targets & achievements" note={`As of ${shortDate(asOf)}`} />
        {team.length === 0 ? <Card className="p-5 text-sm text-text-2">No active salesmen.</Card> : (
          <Reveal className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {team.map((r) => {
              const p = progress.get(r.id!);
              const rank = board.findIndex((b) => b.id === r.id) >= 0 ? [...board].sort((a, b) => b.sales - a.sales).findIndex((b) => b.id === r.id) + 1 : null;
              const msg = motivation(r.name, p, rank, asOf === today);
              const monthHit = !!p && p.monthly.sales_target > 0 && p.monthly.sales >= p.monthly.sales_target;
              return (
                <Card key={r.id} className={cn("p-4", monthHit && "border-emerald-200")}>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <Link href={`/command/salesman/${r.id}?${query}`} className="truncate font-semibold hover:underline">{r.name}</Link>
                    {leader && leader.id === r.id && leader.sales > 0 && <Badge tone="blue">Leading sales</Badge>}
                  </div>
                  {!p ? <p className="text-sm text-text-2">No figures.</p> : (
                    <div className="space-y-3">
                      <div className="space-y-2">
                        <TargetBar label="Today's sales" done={p.daily.sales} target={p.daily.sales_target} kind="sales" />
                        <TargetBar label="This week's sales" done={p.weekly.sales} target={p.weekly.sales_target} kind="sales" />
                        <TargetBar label="Month's sales" done={p.monthly.sales} target={p.monthly.sales_target} kind="sales" />
                      </div>
                      <div className="space-y-2 border-t border-line pt-3">
                        <TargetBar label="Today's collection" done={p.daily.collection} target={p.daily.collection_target} kind="collections" />
                        <TargetBar label="This week's collection" done={p.weekly.collection} target={p.weekly.collection_target} kind="collections" />
                        <TargetBar label="Month's collection" done={p.monthly.collection} target={p.monthly.collection_target} kind="collections" />
                      </div>
                      {!p.has_target && <p className="text-xs text-text-2">No target set for this month. <Link href="/routes" className="text-primary-text hover:underline">Set targets</Link></p>}
                      {msg && <p className={cn("rounded-[var(--radius-control)] px-3 py-2 text-[13px] font-medium", msg.tone === "green" ? "bg-emerald-50 text-emerald-800" : msg.tone === "blue" ? "bg-primary-soft text-primary-text" : "bg-sunken text-text")}>{msg.text}</p>}
                    </div>
                  )}
                </Card>
              );
            })}
          </Reveal>
        )}
      </section>

      {/* 9 · Detail table */}
      <section aria-labelledby="cc-detail" className="space-y-3">
        <SectionTitle id="cc-detail" title="Salesman details" note="Open a salesman for his invoices and payments" />
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Salesman</th>
                <th className="px-3 py-2.5 text-right">Sales</th>
                <th className="hidden px-3 py-2.5 text-right md:table-cell">GST</th>
                <th className="hidden px-3 py-2.5 text-right md:table-cell">Non-GST</th>
                <th className="px-3 py-2.5 text-right">Collected</th>
                <th className="hidden px-3 py-2.5 text-right sm:table-cell">Invoices</th>
                <th className="hidden px-3 py-2.5 text-right lg:table-cell">Shops billed</th>
                <th className="hidden px-4 py-2.5 text-right lg:table-cell">Visits</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.salesmen.map((r) => (
                <tr key={r.id ?? "office"} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-medium">{r.id ? <Link href={`/command/salesman/${r.id}?${query}`} className="hover:underline">{r.name}</Link> : <span className="text-text-2">Office (no salesman)</span>}</td>
                  <td className="tabular px-3 py-2.5 text-right">{inr(r.sales, { decimals: false })}</td>
                  <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{inr(r.gst, { decimals: false })}</td>
                  <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{inr(r.nongst, { decimals: false })}</td>
                  <td className="tabular px-3 py-2.5 text-right">{inr(r.collections, { decimals: false })}</td>
                  <td className="tabular hidden px-3 py-2.5 text-right sm:table-cell">{r.invoices}</td>
                  <td className="tabular hidden px-3 py-2.5 text-right lg:table-cell">{r.customers}</td>
                  <td className="tabular hidden px-4 py-2.5 text-right lg:table-cell">{r.visits ?? "—"}</td>
                </tr>
              ))}
              <tr className="border-t border-slate-200 bg-slate-50 font-semibold">
                <td className="px-4 py-2.5">Total</td>
                <td className="tabular px-3 py-2.5 text-right">{inr(s.total, { decimals: false })}</td>
                <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{inr(s.gst.total, { decimals: false })}</td>
                <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{inr(s.nongst.total, { decimals: false })}</td>
                <td className="tabular px-3 py-2.5 text-right">{inr(c.total, { decimals: false })}</td>
                <td className="tabular hidden px-3 py-2.5 text-right sm:table-cell">{s.invoices}</td>
                <td className="tabular hidden px-3 py-2.5 text-right lg:table-cell">{s.customers}</td>
                <td className="hidden px-4 py-2.5 lg:table-cell" />
              </tr>
            </tbody>
          </table>
        </Card>
      </section>
    </div>
  );
}

function toBoard(r: SalesmanRow, days: number, monthly?: { sales_target: number; sales: number; collection_target: number; collection: number }): BoardRow {
  return {
    id: r.id, name: r.name, sales: r.sales, collections: r.collections, invoices: r.invoices, customers: r.customers,
    avgInvoice: r.invoices ? r.sales / r.invoices : 0, avgDaily: r.sales / days,
    targetPct: monthly ? pct(monthly.sales, monthly.sales_target) : null,
    collTargetPct: monthly ? pct(monthly.collection, monthly.collection_target) : null,
  };
}

function trendText(ch: number | null, prev: string) {
  if (ch === null) return `nothing ${prev} to compare`;
  return `${ch > 0 ? "▲" : ch < 0 ? "▼" : "="} ${Math.abs(ch)}% vs ${prev}`;
}
function share(part: number, total: number) {
  return total > 0 ? `${Math.round((part / total) * 100)}% of collection` : undefined;
}

function SectionTitle({ id, title, note }: { id: string; title: string; note?: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2 id={id} className="text-base font-semibold text-text">{title}</h2>
      {note && <span className="text-xs text-text-2">{note}</span>}
    </div>
  );
}

function CategoryCard({ title, tag, icon: Icon, amount, rows, subset }: { title: string; tag: string; icon: LucideIcon; amount: number; rows: [string, string][]; subset?: boolean }) {
  return (
    <Card className="p-4 transition-[border-color,box-shadow] duration-[160ms] hover:border-field/40 hover:shadow-[var(--shadow-raised)]">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sunken text-text-2"><Icon className="size-[18px]" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[13px] text-text-2">
            <span className="tabular rounded bg-sunken px-1.5 text-[11px] font-semibold text-text">{tag}</span>{title}
          </div>
          <div className="tabular text-[22px] leading-snug font-semibold tracking-[-0.015em] text-text">{inr(amount, { decimals: false })}</div>
          {subset && <div className="text-xs text-text-2">Part of A</div>}
        </div>
      </div>
      <dl className="mt-3 space-y-1 border-t border-line pt-3 text-[13px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2"><dt className="text-text-2">{k}</dt><dd className="tabular font-medium text-text">{v}</dd></div>
        ))}
      </dl>
    </Card>
  );
}

function Mini({ label, value, hint, up }: { label: string; value: string; hint?: string; up?: number | null }) {
  const Icon = up === undefined || up === null || up === 0 ? null : up > 0 ? TrendingUp : TrendingDown;
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-[var(--radius-control)] px-3 py-2.5">
      <span className="truncate text-xs text-text-2">{label}</span>
      <span className="tabular flex items-center gap-1 truncate text-[15px] font-semibold text-text">
        {Icon && <Icon className={cn("size-4", up! > 0 ? "text-emerald-600" : "text-red-600")} aria-hidden />}{value}
      </span>
      {hint && <span className="truncate text-xs text-text-3">{hint}</span>}
    </div>
  );
}

function SplitRow({ label, value, total, color, indent }: { label: string; value: number; total: number; color: string; indent?: boolean }) {
  const w = total > 0 ? Math.max((value / total) * 100, 0) : 0;
  return (
    <div className={cn("mb-3", indent && "ml-4")}>
      <div className="mb-1 flex justify-between gap-2 text-[13px]">
        <span className="text-text-2">{label}</span>
        <span className="tabular font-medium text-text">{inr(value, { decimals: false })}</span>
      </div>
      <div className="h-1.5 rounded-full bg-sunken"><div className="grow-x h-1.5 rounded-full" style={{ width: `${w}%`, background: color }} /></div>
    </div>
  );
}

