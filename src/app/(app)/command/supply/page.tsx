import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { AlertTriangle, CalendarClock, CheckCircle2, Ship } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { getBusinessSettings } from "@/lib/business";
import { date, inr, inrCompact } from "@/lib/format";
import { todayIST } from "@/lib/gst";
import { periodFrom } from "@/lib/periods";
import { PACKAGING_STAGE, SHIPMENT_MODE, SHIPMENT_STATUS, SUPPLY_ORDER_STATUS } from "@/lib/status";
import { Badge, Card, cn } from "@/components/ui";
import { Reveal } from "@/components/anim/reveal";
import { CommandArea, Figures, PeriodBar } from "../command-ui";
import { CommandTabs } from "../command-tabs";
import { loadSupplyCommand } from "../supply-data";

export const metadata: Metadata = { title: "Supply chain · Command Center" };

const money = (v: number) => inr(v, { decimals: false });
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 1000) / 10}%` : "—");
const units = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 3 });

export default async function SupplyCommandPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireRole("super_admin", "manager");
  if (!(await getBusinessSettings()).supplyChain) notFound();
  const sp = await searchParams;
  const today = todayIST();
  const period = periodFrom(sp, today);
  const d = await loadSupplyCommand(period.from, period.to, today);
  const p = d.period, now = d.now;
  const stockTotal = Object.values(now.stockBy).reduce((t, a) => t + a.value, 0);

  return (
    <CommandArea>
      <header className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-text sm:text-[28px]">Supply chain</h1>
        <PeriodBar key={`${period.from}-${period.to}`} period={period} today={today} />
      </header>
      <CommandTabs supplyChain />
      <Figures>
        <div className="space-y-5">
          {/* Needs attention */}
          <Card className="p-5">
            <div className="mb-3 flex items-center gap-2"><AlertTriangle className="size-5 text-[var(--amber-600)]" aria-hidden /><h2 className="font-semibold text-text">Needs attention now</h2></div>
            {d.alerts.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-text-2"><CheckCircle2 className="size-4 text-[var(--green-600)]" aria-hidden /> Nothing waiting: no approvals, late shipments, old QC or overdue bills.</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {d.alerts.map((a) => (
                  <li key={a.key}>
                    <Link href={a.href} className="flex items-center gap-3 rounded-lg border border-line px-3 py-2.5 text-sm hover:bg-sunken">
                      <span className="tabular min-w-7 rounded-full bg-[var(--amber-100)] px-2 text-center font-semibold text-[var(--amber-800)]">{a.count}</span>
                      <span className="text-text">{a.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* The period */}
          <Reveal className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label="Ordered" value={money(p.ordered.value)} sub={`${p.ordered.count} purchase order${p.ordered.count === 1 ? "" : "s"} approved`} />
            <Tile label="Received" value={money(p.received.value)} sub={`${units(p.received.units)} units · ${p.received.receipts} receipt${p.received.receipts === 1 ? "" : "s"}${p.received.damaged ? ` · ${units(p.received.damaged)} damaged` : ""}`} />
            <Tile label="Paid to suppliers" value={money(p.money.paid)} sub={`${p.money.payments} payment${p.money.payments === 1 ? "" : "s"} · billed ${money(p.money.billed)}`} />
            <Tile label={`Exchange ${p.money.fx > 0 ? "loss" : "gain"}`} value={money(Math.abs(p.money.fx))} tone={p.money.fx > 0 ? "red" : p.money.fx < 0 ? "green" : undefined} sub="on supplier payments in this period" />
          </Reveal>

          <Reveal className="grid gap-5 lg:grid-cols-3">
            {/* Pipeline */}
            <Card className="p-5">
              <h2 className="font-semibold text-text">Purchase orders now</h2>
              <p className="mb-3 text-sm text-text-2">Still to come from suppliers: <b className="tabular text-text">{money(now.toCome)}</b></p>
              <ul className="space-y-2 text-sm">
                {now.pipeline.map((s) => (
                  <li key={s.status} className="flex items-center justify-between gap-2">
                    <Badge tone={SUPPLY_ORDER_STATUS[s.status]?.tone ?? "slate"}>{SUPPLY_ORDER_STATUS[s.status]?.label ?? s.status}</Badge>
                    <span className="tabular text-text-2">{s.count} · <span className="font-medium text-text">{money(s.value)}</span></span>
                  </li>
                ))}
              </ul>
            </Card>
            {/* Stock by area */}
            <Card className="p-5">
              <h2 className="font-semibold text-text">Imported stock now</h2>
              <p className="mb-3 text-sm text-text-2">At batch cost (landed where known): <b className="tabular text-text">{money(stockTotal)}</b></p>
              <ul className="space-y-2 text-sm">
                {([["qc", "Waiting for QC"], ["packing", "At packing / production"], ["saleable", "Ready to sell"], ["rejected", "Rejected"]] as const).map(([k, label]) => (
                  <li key={k} className="flex items-center justify-between gap-2">
                    <span className="text-text-2">{label}</span>
                    <span className="tabular">{units(now.stockBy[k].units)} units · <span className="font-medium text-text">{money(now.stockBy[k].value)}</span></span>
                  </li>
                ))}
              </ul>
            </Card>
            {/* Payables */}
            <Card className="p-5">
              <h2 className="font-semibold text-text">Owed to suppliers</h2>
              <p className="mb-3 text-sm text-text-2">At bill rates: <b className="tabular text-text">{money(now.payables.toPay)}</b></p>
              <dl className="tabular space-y-1.5 text-sm">
                <Row k="Overdue" v={money(now.payables.overdue)} tone={now.payables.overdue > 0 ? "red" : undefined} />
                <Row k="Due in 7 days" v={money(now.payables.dueWeek)} />
                <Row k="Advances not used" v={now.payables.advances.map(([c, v]) => `${c === "CNY" ? "¥" : c === "USD" ? "$" : "₹"}${v.toLocaleString("en-IN")}`).join(" · ") || "—"} />
              </dl>
              {now.payables.bySupplier.length > 0 && (
                <ul className="mt-3 divide-y divide-line border-t border-line text-sm">
                  {now.payables.bySupplier.map((s) => (
                    <li key={s.name} className="flex justify-between gap-2 py-1.5"><span className="truncate text-text">{s.name}</span><span className="tabular">{money(s.owed)}{s.overdue > 0 && <span className="ml-1 text-xs text-[var(--red-700)]">({money(s.overdue)} late)</span>}</span></li>
                  ))}
                </ul>
              )}
              <Link href="/supply/money" className="mt-3 inline-block text-xs font-semibold text-primary-text hover:underline">Bills &amp; payments</Link>
            </Card>
          </Reveal>

          {/* Packaging development */}
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-text">Packaging, packing and transfers</h2>
              <Link href="/supply/packaging" className="text-xs font-semibold text-primary-text hover:underline">Packaging</Link>
            </div>
            <dl className="tabular mt-2 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
              <Row k="Packed in this period" v={p.packing.units ? `${units(p.packing.units)} units · ${money(p.packing.value)}` : "—"} />
              <Row k="Packing labour" v={p.packing.labour ? money(p.packing.labour) : "—"} />
              <Row k="On the road now" v={now.onRoad.trips ? `${now.onRoad.trips} trip${now.onRoad.trips === 1 ? "" : "s"} · ${units(now.onRoad.units)} units` : "—"} />
              <Row k="Value on the road" v={now.onRoad.value ? money(now.onRoad.value) : "—"} />
            </dl>
            <h3 className="mt-4 text-sm font-semibold text-text">Packaging development</h3>
            {now.packaging.pieces === 0 ? (
              <p className="mt-2 text-sm text-text-2">{now.packaging.projects ? "No pieces in the active projects yet." : "No packaging project in progress."}</p>
            ) : (
              <>
                <p className="mb-3 text-sm text-text-2">{now.packaging.projects} project{now.packaging.projects === 1 ? "" : "s"} in progress · {now.packaging.pieces} piece{now.packaging.pieces === 1 ? "" : "s"}{now.packaging.samplesPending ? ` · ${now.packaging.samplesPending} sample${now.packaging.samplesPending === 1 ? "" : "s"} being checked` : ""}</p>
                <div className="flex flex-wrap gap-2">
                  {Object.keys(PACKAGING_STAGE).filter((k) => now.packaging.byStage[k]).map((k) => (
                    <Badge key={k} tone={PACKAGING_STAGE[k].tone}>{now.packaging.byStage[k]} · {PACKAGING_STAGE[k].label}</Badge>
                  ))}
                </div>
                {now.packaging.late.length > 0 && (
                  <ul className="mt-3 divide-y divide-line border-t border-line text-sm">
                    {now.packaging.late.map((p) => (
                      <li key={p.id} className="flex justify-between gap-2 py-1.5"><Link href={`/supply/packaging/${p.id}`} className="truncate text-text hover:underline">{p.name}</Link><span className="text-xs text-[var(--red-700)]">late · {date(p.date)}</span></li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </Card>

          {/* Shipments */}
          <Card className="overflow-x-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
              <div className="flex items-center gap-2"><Ship className="size-5 text-text-3" aria-hidden /><h2 className="font-semibold text-text">Shipments on the way</h2></div>
              {now.costsOpen.length > 0 && <Link href="/supply/shipments?view=costs" className="text-xs font-semibold text-primary-text hover:underline">{now.costsOpen.length} delivered with costs open</Link>}
            </div>
            {now.onWay.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-text-2">Nothing on the way.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-sunken text-left text-xs font-medium text-text-2">
                  <tr><th className="px-5 py-2.5">Shipment</th><th className="px-3 py-2.5">Status</th><th className="px-3 py-2.5">ETA</th><th className="px-5 py-2.5 text-right">Goods</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {now.onWay.map((s) => (
                    <tr key={s.id}>
                      <td className="px-5 py-2.5"><Link href={`/supply/shipments/${s.id}`} className="font-mono text-xs font-medium hover:underline">{s.no}</Link><div className="text-xs text-text-2">{SHIPMENT_MODE[s.mode]}{s.route ? ` · ${s.route}` : ""}</div></td>
                      <td className="px-3 py-2.5"><Badge tone={SHIPMENT_STATUS[s.status].tone}>{SHIPMENT_STATUS[s.status].label}</Badge></td>
                      <td className="px-3 py-2.5">{s.eta ? <Badge tone={s.late ? "red" : "blue"}>{s.late ? "Late · " : ""}{date(s.eta)}</Badge> : "—"}</td>
                      <td className="tabular px-5 py-2.5 text-right font-medium">{money(s.goods)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          <Reveal className="grid gap-5 md:grid-cols-2">
            <Card className="p-5">
              <h2 className="font-semibold text-text">Landed cost in this period</h2>
              <p className="mb-3 text-sm text-text-2">{p.landed.shipments} shipment{p.landed.shipments === 1 ? "" : "s"} delivered</p>
              <dl className="tabular space-y-1.5 text-sm">
                <Row k="Goods (at PO rates)" v={money(p.landed.goods)} />
                <Row k="Freight, duty and other costs" v={money(p.landed.costs)} />
                <Row k="Costs on top of goods" v={pct(p.landed.costs, p.landed.goods)} />
              </dl>
            </Card>
            <Card className="p-5">
              <h2 className="font-semibold text-text">Receiving and QC in this period</h2>
              <p className="mb-3 text-sm text-text-2">{units(now.qcWaiting)} units waiting for QC now</p>
              <dl className="tabular space-y-1.5 text-sm">
                <Row k="Damaged on arrival" v={`${units(p.received.damaged)} (${pct(p.received.damaged, p.received.units)})`} />
                <Row k="Will not come (short)" v={units(p.received.short)} />
                <Row k="Passed QC" v={units(p.qc.passed)} />
                <Row k="Rejected in QC" v={`${units(p.qc.rejected)} (${pct(p.qc.rejected, p.qc.passed + p.qc.rejected)})`} tone={p.qc.rejected > 0 ? "red" : undefined} />
              </dl>
            </Card>
          </Reveal>

          <Reveal className="grid gap-5 lg:grid-cols-[3fr_2fr]">
            <Card className="overflow-x-auto">
              <div className="border-b border-line px-5 py-3"><h2 className="font-semibold text-text">Suppliers in this period</h2><p className="text-sm text-text-2">From goods received in the period.</p></div>
              {d.suppliers.length === 0 ? (
                <p className="px-5 py-8 text-center text-sm text-text-2">No goods received in this period.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="border-b border-line bg-sunken text-left text-xs font-medium text-text-2">
                    <tr><th className="px-5 py-2.5">Supplier</th><th className="px-3 py-2.5 text-right">Units</th><th className="px-3 py-2.5 text-right">On time</th><th className="px-3 py-2.5 text-right">Damaged</th><th className="px-5 py-2.5 text-right">QC rejected</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {d.suppliers.map((s) => (
                      <tr key={s.name}>
                        <td className="px-5 py-2.5 font-medium">{s.name}<div className="text-xs text-text-2">{s.orders} order{s.orders === 1 ? "" : "s"} · {s.receipts} receipt{s.receipts === 1 ? "" : "s"}</div></td>
                        <td className="tabular px-3 py-2.5 text-right">{units(s.units)}</td>
                        <td className="tabular px-3 py-2.5 text-right">{pct(s.onTime, s.receipts)}</td>
                        <td className="tabular px-3 py-2.5 text-right">{pct(s.damaged, s.units)}</td>
                        <td className="tabular px-5 py-2.5 text-right">{pct(s.rejected, s.checked)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card className="p-5">
              <div className="mb-3 flex items-center gap-2"><CalendarClock className="size-5 text-text-3" aria-hidden /><h2 className="font-semibold text-text">Next 14 days</h2></div>
              {d.upcoming.length === 0 ? (
                <p className="text-sm text-text-2">No arrivals or bills due.</p>
              ) : (
                <ul className="divide-y divide-line text-sm">
                  {d.upcoming.map((u, i) => (
                    <li key={i} className="flex items-start justify-between gap-3 py-2">
                      <span><span className="block text-xs text-text-2">{date(u.date)} · {u.kind}</span><Link href={u.href} className="hover:underline">{u.text}</Link></span>
                      {(u as { amount?: number }).amount ? <span className="tabular shrink-0 font-medium">{inrCompact((u as { amount?: number }).amount)}</span> : null}
                    </li>
                  ))}
                </ul>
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

function Row({ k, v, tone }: { k: string; v: string; tone?: "red" }) {
  return <div className="flex justify-between gap-3"><dt className="text-text-2">{k}</dt><dd className={cn("text-right font-medium text-text", tone === "red" && "text-[var(--red-700)]")}>{v}</dd></div>;
}
