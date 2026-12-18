import Link from "next/link";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { getBusinessSettings } from "@/lib/business";
import { inr } from "@/lib/format";
import { todayIST } from "@/lib/gst";
import { periodFrom } from "@/lib/periods";
import { Card, cn } from "@/components/ui";
import { Reveal } from "@/components/anim/reveal";
import { CommandArea, Figures, PeriodBar } from "../command-ui";
import { CommandTabs } from "../command-tabs";
import { loadBusinessCommand } from "../business-data";

export const metadata: Metadata = { title: "Money & stock · Command Center" };

const money = (v: number) => inr(v, { decimals: false });

export default async function BusinessCommandPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireRole("super_admin", "manager");
  const settings = await getBusinessSettings();
  const sp = await searchParams;
  const today = todayIST();
  const period = periodFrom(sp, today);
  const d = await loadBusinessCommand(period.from, period.to, today, settings.supplyChain);
  const p = d.period;
  const owed = d.payables.purchases + d.payables.supply;
  const owedLate = d.payables.purchasesOverdue + d.payables.supplyOverdue;
  const ageMax = Math.max(1, ...d.receivables.ageing.map((a) => a.value));

  return (
    <CommandArea>
      <header className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-text sm:text-[28px]">Money &amp; stock</h1>
        <PeriodBar key={`${period.from}-${period.to}`} period={period} today={today} />
      </header>
      <CommandTabs supplyChain={settings.supplyChain} />
      <Figures>
        <div className="space-y-5">
          {/* The period */}
          <Reveal className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label="Sales" value={money(p.sales)} sub={`${p.invoices} invoice${p.invoices === 1 ? "" : "s"} with GST`} />
            <Tile label="Gross profit" value={money(p.grossProfit)} sub={p.margin != null ? `${Math.round(p.margin * 1000) / 10}% of sales before GST${p.uncosted > 0 ? ` · ${money(p.uncosted)} without a cost price` : ""}` : "No cost prices for these sales"} />
            <Tile label="Collected" value={money(p.collections)} sub={`${p.payments} payment${p.payments === 1 ? "" : "s"}`} />
            <Tile label="Money in minus out" value={money(p.net)} tone={p.net < 0 ? "red" : "green"} sub="collected − expenses − paid to suppliers" />
          </Reveal>

          <Reveal className="grid gap-5 lg:grid-cols-3">
            <Card className="p-5">
              <h2 className="font-semibold text-text">Out in this period</h2>
              <dl className="tabular mt-3 space-y-1.5 text-sm">
                <Row k="Expenses" v={money(p.expenses)} />
                {p.expensesInCost > 0 && <Row k="Packing & freight (in product cost)" v={money(p.expensesInCost)} />}
                <Row k="Paid to suppliers" v={money(p.paidSuppliers)} />
                <Row k="Purchases received" v={money(p.purchases)} />
              </dl>
              <div className="mt-3 flex gap-3 text-xs font-semibold">
                <Link href="/expenses" className="text-primary-text hover:underline">Expenses</Link>
                <Link href="/purchases" className="text-primary-text hover:underline">Purchases</Link>
                {settings.supplyChain && <Link href="/supply/money" className="text-primary-text hover:underline">Supplier bills</Link>}
              </div>
            </Card>

            <Card className="p-5">
              <h2 className="font-semibold text-text">Owed to us now</h2>
              <p className="mb-3 text-sm text-text-2"><b className="tabular text-text">{money(d.receivables.outstanding)}</b> from {d.receivables.customers} {d.receivables.customers === 1 ? settings.terms.oneLower : settings.terms.manyLower} · <span className={d.receivables.overdue > 0 ? "text-[var(--red-700)]" : ""}>{money(d.receivables.overdue)} overdue</span></p>
              <ul className="space-y-2 text-sm">
                {d.receivables.ageing.map((a, i) => (
                  <li key={a.label}>
                    <div className="flex justify-between gap-2"><span className="text-text-2">{a.label}</span><span className="tabular font-medium">{money(a.value)}</span></div>
                    <div className="mt-1 h-1.5 rounded-full bg-sunken"><div className="h-1.5 rounded-full" style={{ width: `${(a.value / ageMax) * 100}%`, background: i === 0 ? "var(--blue-600)" : i < 3 ? "var(--amber-600)" : "var(--red-600)" }} /></div>
                  </li>
                ))}
              </ul>
            </Card>

            <Card className="p-5">
              <h2 className="font-semibold text-text">We owe now</h2>
              <p className="mb-3 text-sm text-text-2"><b className="tabular text-text">{money(owed)}</b> · <span className={owedLate > 0 ? "text-[var(--red-700)]" : ""}>{money(owedLate)} overdue</span></p>
              <dl className="tabular space-y-1.5 text-sm">
                <Row k="Purchase bills" v={money(d.payables.purchases)} />
                {settings.supplyChain && <Row k="Supply chain bills" v={money(d.payables.supply)} />}
              </dl>
            </Card>
          </Reveal>

          <Reveal className="grid gap-5 lg:grid-cols-[3fr_2fr]">
            <Card className="overflow-x-auto">
              <div className="border-b border-line px-5 py-3"><h2 className="font-semibold text-text">Who owes the most</h2><p className="text-sm text-text-2">Overdue first.</p></div>
              {d.receivables.top.length === 0 ? (
                <p className="px-5 py-8 text-center text-sm text-text-2">Nothing outstanding.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="border-b border-line bg-sunken text-left text-xs font-medium text-text-2">
                    <tr><th className="px-5 py-2.5">{settings.terms.one}</th><th className="px-3 py-2.5 text-right">Outstanding</th><th className="px-5 py-2.5 text-right">Overdue</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {d.receivables.top.map((r) => (
                      <tr key={r.id}>
                        <td className="px-5 py-2.5"><Link href={`/retailers/${r.id}`} className="font-medium hover:underline">{r.name}</Link></td>
                        <td className="tabular px-3 py-2.5 text-right">{money(r.outstanding)}</td>
                        <td className={cn("tabular px-5 py-2.5 text-right", r.overdue > 0 && "font-medium text-[var(--red-700)]")}>{r.overdue > 0 ? money(r.overdue) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card className="p-5">
              <h2 className="font-semibold text-text">Stock now</h2>
              <p className="mb-3 text-sm text-text-2"><b className="tabular text-text">{money(d.stock.value)}</b> · {d.stock.units.toLocaleString("en-IN")} units</p>
              <ul className="divide-y divide-line text-sm">
                {d.stock.brands.map((b) => (
                  <li key={b.name} className="flex justify-between gap-2 py-1.5"><span className="text-text">{b.name}</span><span className="tabular">{b.units.toLocaleString("en-IN")} · <span className="font-medium">{money(b.value)}</span></span></li>
                ))}
              </ul>
              {d.stock.low > 0 && (
                <Link href="/stock" className="mt-3 inline-block text-xs font-semibold text-[var(--amber-800)] hover:underline">
                  {d.stock.low} product{d.stock.low === 1 ? "" : "s"} below minimum{d.stock.out > 0 ? ` (${d.stock.out} out of stock)` : ""}
                </Link>
              )}
            </Card>
          </Reveal>
        </div>
      </Figures>
    </CommandArea>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: "red" | "green" }) {
  return (
    <Card className="p-5">
      <div className="text-sm text-text-2">{label}</div>
      <div className={cn("tabular mt-1 text-2xl font-semibold tracking-tight text-text", tone === "red" && "text-[var(--red-700)]", tone === "green" && "text-[var(--green-700)]")}>{value}</div>
      <div className="mt-1 text-xs text-text-2">{sub}</div>
    </Card>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between gap-3"><dt className="text-text-2">{k}</dt><dd className="text-right font-medium text-text">{v}</dd></div>;
}
