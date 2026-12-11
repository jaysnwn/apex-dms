import type { Metadata } from "next";
import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { inr } from "@/lib/format";
import { todayIST } from "@/lib/gst";
import { periodFrom, periodHeading, shortDate, targetLabels } from "@/lib/periods";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { KpiTile } from "@/components/kpi";
import { Reveal } from "@/components/anim/reveal";
import { CommandArea, Figures, PeriodFilter, TargetBar, TrendPanel } from "../../command-ui";
import { loadCommand, loadProgress } from "../../data";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const metadata: Metadata = { title: "Salesman performance" };

// One salesman in the Command Center: his figures for the chosen period, his
// targets, his trend, and every invoice and payment behind the totals.
export default async function SalesmanPerformancePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  await requireRole("super_admin", "manager");
  const { id } = await params;
  const sp = await searchParams;
  const today = todayIST();
  const period = periodFrom(sp, today);
  const fy = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) >= 4 ? 0 : 1);

  const supabase = await createClient();
  const { data: person } = await supabase.from("tenant_people").select("id, full_name, role, is_active").eq("id", id).maybeSingle();
  if (!person) return <Alert>Salesman not found.</Alert>;

  const { data, error } = await loadCommand(period.from, period.to, id);
  const asOf = period.to < today ? period.to : today;
  const progress = person.is_active ? (await loadProgress([id], asOf)).get(id) : undefined;
  const L = targetLabels(asOf, today);

  return (
    <CommandArea>
      <PageHeader
        title={person.full_name as string}
        description={`${periodHeading(period)}${person.is_active ? "" : " · no longer active"}`}
      />
      <div className="mb-6"><PeriodFilter key={`${period.from}-${period.to}`} period={period} today={today} fyYears={[fy, fy - 1, fy - 2, fy - 3]} /></div>
      {error || !data ? <Alert>{error ?? "Could not load the figures."}</Alert> : (
        <Figures>
          <div className="space-y-8">
            <section aria-labelledby="sp-sales" className="space-y-3">
              <h2 id="sp-sales" className="text-base font-semibold">Sales</h2>
              <Reveal className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <KpiTile id={`sp-s-${id}-${period.from}-${period.to}`} label="Total sales" value={data.sales.total} full={inr(data.sales.total)} sub={`${plural(data.sales.invoices, "invoice")} · ${plural(data.sales.customers, "shop")}`} trend={data.series.map((p) => p.s)} />
                <KpiTile id={`sp-g-${id}-${period.from}-${period.to}`} label="GST sales" value={data.sales.gst.total} full={inr(data.sales.gst.total)} sub={`${plural(data.sales.gst.invoices, "invoice")} · GST ${inr(data.sales.gst.tax, { decimals: false })}`} />
                <KpiTile id={`sp-n-${id}-${period.from}-${period.to}`} label="Non-GST sales" value={data.sales.nongst.total} full={inr(data.sales.nongst.total)} sub={plural(data.sales.nongst.invoices, "invoice")} />
                <KpiTile id={`sp-b-${id}-${period.from}-${period.to}`} label="GST sales to GST-registered shops" value={data.sales.b2b.total} full={inr(data.sales.b2b.total)} sub={`part of GST sales · ${plural(data.sales.b2b.shops, "shop")}`} />
              </Reveal>
            </section>

            <section aria-labelledby="sp-coll" className="space-y-3">
              <h2 id="sp-coll" className="text-base font-semibold">Collections</h2>
              <Reveal className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <KpiTile id={`sp-c-${id}-${period.from}-${period.to}`} label="Total collected" value={data.collections.total} full={inr(data.collections.total)} sub={`${plural(data.collections.payments, "payment")} · cash ${inr(data.collections.cash, { decimals: false })} · UPI ${inr(data.collections.upi, { decimals: false })}`} trend={data.series.map((p) => p.c)} />
                <KpiTile id={`sp-cg-${id}-${period.from}-${period.to}`} label="Against GST bills" value={data.collections.gst} full={inr(data.collections.gst)} />
                <KpiTile id={`sp-cn-${id}-${period.from}-${period.to}`} label="Against non-GST bills" value={data.collections.nongst} full={inr(data.collections.nongst)} sub={data.collections.not_applied > 0 ? `${inr(data.collections.not_applied, { decimals: false })} not applied to a bill` : undefined} />
                <KpiTile id={`sp-v-${id}-${period.from}-${period.to}`} label="Shops visited" format="int" value={data.salesmen[0]?.shops_visited ?? 0} full={String(data.salesmen[0]?.shops_visited ?? 0)} sub={`${plural(data.salesmen[0]?.visits ?? 0, "visit")} completed`} />
              </Reveal>
              {data.collections.unverified > 0 && <p className="text-xs text-text-2">{inr(data.collections.unverified, { decimals: false })} still with him, not yet verified.</p>}
            </section>

            {progress && (
              <section aria-labelledby="sp-targets" className="space-y-3">
                <h2 id="sp-targets" className="text-base font-semibold">Targets <span className="text-xs font-normal text-text-2">as of {shortDate(asOf)}</span></h2>
                <Card className="grid gap-4 p-5 md:grid-cols-2">
                  <div className="space-y-2">
                    <TargetBar label={L.daySales} done={progress.daily.sales} target={progress.daily.sales_target} kind="sales" />
                    <TargetBar label={L.weekSales} done={progress.weekly.sales} target={progress.weekly.sales_target} kind="sales" />
                    <TargetBar label={L.monthSales} done={progress.monthly.sales} target={progress.monthly.sales_target} kind="sales" />
                  </div>
                  <div className="space-y-2">
                    <TargetBar label={L.dayColl} done={progress.daily.collection} target={progress.daily.collection_target} kind="collections" />
                    <TargetBar label={L.weekColl} done={progress.weekly.collection} target={progress.weekly.collection_target} kind="collections" />
                    <TargetBar label={L.monthColl} done={progress.monthly.collection} target={progress.monthly.collection_target} kind="collections" />
                  </div>
                </Card>
              </section>
            )}

            <section aria-label="Trends" className="grid gap-3 lg:grid-cols-2">
              <TrendPanel key={`${period.from}-${period.to}`} series={data.series} metric="sales" title="His sales" color="var(--blue-600)" days={data.days} />
              <TrendPanel key={`${period.from}-${period.to}`} series={data.series} metric="collections" title="His collections" color="var(--amber-600)" days={data.days} />
            </section>

            <section aria-labelledby="sp-txn" className="space-y-3">
              <h2 id="sp-txn" className="text-base font-semibold">Invoices and payments</h2>
              <Card className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Date</th>
                      <th className="px-3 py-2.5">Retailer</th>
                      <th className="px-3 py-2.5">Document</th>
                      <th className="px-3 py-2.5 text-right">Invoice amount</th>
                      <th className="hidden px-3 py-2.5 text-right md:table-cell">GST</th>
                      <th className="px-3 py-2.5 text-right">Collected</th>
                      <th className="px-4 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data.transactions ?? []).length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-text-2">No invoices or payments in this period.</td></tr>}
                    {(data.transactions ?? []).map((t) => (
                      <tr key={`${t.kind}-${t.id}`} className="hover:bg-slate-50">
                        <td className="tabular px-4 py-2.5 whitespace-nowrap">{shortDate(t.date)}</td>
                        <td className="px-3 py-2.5">{t.shop}</td>
                        <td className="px-3 py-2.5"><Link href={t.kind === "invoice" ? `/sales/invoices/${t.id}` : `/payments/${t.id}`} className="font-mono text-xs font-medium hover:underline">{t.no}</Link></td>
                        <td className="tabular px-3 py-2.5 text-right">{t.kind === "invoice" ? inr(t.amount) : ""}</td>
                        <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{t.kind === "invoice" ? (t.gst ? inr(t.tax) : "—") : ""}</td>
                        <td className="tabular px-3 py-2.5 text-right">{t.kind === "payment" ? inr(t.amount) : ""}</td>
                        <td className="px-4 py-2.5">
                          {t.kind === "invoice"
                            ? Number(t.open) <= 0 ? <Badge tone="green">Paid</Badge> : Number(t.open) < Number(t.amount) ? <Badge tone="amber">Part paid · {inr(t.open, { decimals: false })} due</Badge> : <Badge tone="red">Unpaid</Badge>
                            : t.verified ? <Badge tone="green">{t.method === "upi" ? "UPI" : "Cash"} received</Badge> : <Badge tone="blue">With salesman</Badge>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
              {(data.transactions ?? []).length >= 600 && <p className="text-xs text-text-2">Showing the latest 600. Choose a shorter period to see the rest.</p>}
            </section>
          </div>
        </Figures>
      )}
    </CommandArea>
  );
}
