import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { FileText, PackageCheck, Pencil } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, dateTime, inr, qty } from "@/lib/format";
import { COST_BASIS, CURRENCY_SIGN, SHIPMENT_COST_TYPE, SHIPMENT_MODE, SHIPMENT_STATUS } from "@/lib/status";
import { Alert, Badge, Card } from "@/components/ui";
import { LinkButton } from "@/components/chip";
import { CancelShipmentButton, CostButton, DeleteCostButton, FinalizeButton, ShipmentStepButton, type CostRow } from "../../shipment-actions";

export const metadata: Metadata = { title: "Shipment" };

type Alloc = { shipment_line_id: string; order_line_id: string; qty: number; goods_unit: number; goods_inr: number; extra_inr: number; landed_unit: number; breakdown: Record<string, number> };

export default async function ShipmentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  const { profile } = await requireRole("super_admin", "manager", "warehouse");
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: s } = await supabase.from("shipments").select("*, suppliers(id, name)").eq("id", id).maybeSingle();
  if (!s) notFound();
  const [{ data: lines }, { data: costs }, { data: alloc }, { data: basisUsed }, { data: events }, { data: receipts }, { data: people }, { data: vendors }, { data: rates }] = await Promise.all([
    supabase.from("shipment_lines")
      .select("id, order_line_id, qty, weight_kg, volume_cbm, supply_order_lines(order_id, line_no, products(name, sku, unit_code), supply_orders(id, po_no, status, suppliers(name)))")
      .eq("shipment_id", id),
    supabase.from("shipment_costs").select("*, suppliers(name), supply_bills(id, bill_no)").eq("shipment_id", id).order("created_at"),
    supabase.rpc("shipment_allocation", { p_shipment_id: id }),
    supabase.rpc("shipment_cost_basis", { p_shipment_id: id }),
    supabase.from("shipment_events").select("id, status, note, created_by, created_at").eq("shipment_id", id).order("created_at"),
    supabase.from("goods_receipts").select("id, grn_no, order_id, received_on, goods_receipt_lines(order_line_id, received_qty, damaged_qty, short_qty)").eq("shipment_id", id).order("created_at"),
    supabase.from("tenant_people").select("id, full_name"),
    supabase.from("suppliers").select("id, name").eq("is_active", true).order("name"),
    supabase.from("exchange_rates").select("currency, rate, rate_date").order("rate_date", { ascending: false }).limit(20),
  ]);

  const uMap = new Map((people ?? []).map((u) => [u.id as string, u.full_name as string]));
  const aMap = new Map(((alloc ?? []) as unknown as Alloc[]).map((a) => [a.shipment_line_id, a]));
  const usedMap = new Map((basisUsed ?? []).map((b) => [b.cost_id as string, b.basis_used as string | null]));
  const lastRate: Record<string, number> = {};
  for (const r of rates ?? []) if (!lastRate[r.currency]) lastRate[r.currency] = Number(r.rate);

  // received / short per order line on this shipment
  const got = new Map<string, { recv: number; dmg: number; short: number }>();
  for (const r of receipts ?? []) {
    for (const l of (r.goods_receipt_lines as unknown as { order_line_id: string; received_qty: number; damaged_qty: number; short_qty: number }[]) ?? []) {
      const g = got.get(l.order_line_id) ?? { recv: 0, dmg: 0, short: 0 };
      got.set(l.order_line_id, { recv: g.recv + Number(l.received_qty), dmg: g.dmg + Number(l.damaged_qty), short: g.short + Number(l.short_qty) });
    }
  }
  type L = { id: string; order_line_id: string; qty: number; weight_kg: number | null; volume_cbm: number | null; poId: string; poNo: string; poStatus: string; supplier: string; lineNo: number; name: string; sku: string; unit: string };
  const rows: L[] = (lines ?? []).map((l) => {
    const ol = l.supply_order_lines as unknown as { order_id: string; line_no: number; products: { name: string; sku: string; unit_code: string }; supply_orders: { id: string; po_no: string; status: string; suppliers: { name: string } } };
    return {
      id: l.id, order_line_id: l.order_line_id, qty: Number(l.qty), weight_kg: l.weight_kg != null ? Number(l.weight_kg) : null, volume_cbm: l.volume_cbm != null ? Number(l.volume_cbm) : null,
      poId: ol.supply_orders.id, poNo: ol.supply_orders.po_no, poStatus: ol.supply_orders.status, supplier: ol.supply_orders.suppliers?.name ?? "",
      lineNo: ol.line_no, name: ol.products.name, sku: ol.products.sku, unit: ol.products.unit_code,
    };
  }).sort((a, b) => a.poNo.localeCompare(b.poNo) || a.lineNo - b.lineNo);
  const pos = [...new Map(rows.map((r) => [r.poId, r])).values()];

  const spread = (costs ?? []).filter((c) => c.basis);
  const igst = (costs ?? []).filter((c) => !c.basis);
  const totalCosts = spread.reduce((t, c) => t + Number(c.amount_inr), 0);
  const goods = [...aMap.values()].reduce((t, a) => t + Number(a.goods_inr), 0);
  const estimates = spread.some((c) => c.is_estimate);
  const fallback = spread.some((c) => usedMap.get(c.id) && usedMap.get(c.id) !== c.basis);
  const st = SHIPMENT_STATUS[s.status];
  const isOffice = profile.role !== "warehouse";
  const isAdmin = profile.role === "super_admin";
  const active = s.status !== "cancelled";
  const onTheWay = ["planned", "in_transit", "at_port", "cleared"].includes(s.status);
  const editable = isOffice && active && !s.costs_final;
  const fw = s.suppliers as unknown as { id: string; name: string } | null;

  return (
    <>
      {sp.saved && <div className="mb-4"><Alert tone="green">Shipment saved. Add its costs below as quotes and bills come in.</Alert></div>}

      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-mono text-lg font-semibold">{s.shipment_no}</h2>
            <Badge tone={st.tone}>{st.label}</Badge>
            {s.costs_final && <Badge tone="green">Costs final</Badge>}
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {SHIPMENT_MODE[s.mode]}{[s.origin_port, s.destination_port].some(Boolean) ? ` · ${[s.origin_port, s.destination_port].filter(Boolean).join(" → ")}` : ""}
            {fw && <> · <Link href={`/purchases/suppliers/${fw.id}`} className="font-medium text-slate-900 hover:underline">{fw.name}</Link></>}
          </p>
          <p className="text-sm text-slate-500">
            {[s.bl_no && `${s.mode === "air" ? "AWB" : s.mode === "sea" ? "B/L" : "Ref"} ${s.bl_no}`, s.container_no && `Container ${s.container_no}`, s.boe_no && `Bill of Entry ${s.boe_no}${s.boe_date ? ` (${date(s.boe_date)})` : ""}`].filter(Boolean).join(" · ") || "No B/L or Bill of Entry entered yet"}
          </p>
          <p className="text-sm text-slate-500">
            {[s.etd && `ETD ${date(s.etd)}`, s.eta && `ETA ${date(s.eta)}`, s.shipped_on && `shipped ${date(s.shipped_on)}`, s.arrived_on && `at port ${date(s.arrived_on)}`, s.cleared_on && `cleared ${date(s.cleared_on)}`, s.delivered_on && `delivered ${date(s.delivered_on)}`].filter(Boolean).join(" · ")}
          </p>
          {s.status === "cancelled" && <p className="mt-1 text-sm text-slate-500">Cancelled {dateTime(s.cancelled_at)}: {s.cancel_reason}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {isOffice && s.status === "planned" && <ShipmentStepButton shipmentId={s.id} action="in_transit" label="Shipped" primary />}
          {isOffice && ["planned", "in_transit"].includes(s.status) && <ShipmentStepButton shipmentId={s.id} action="at_port" label="Arrived at port" primary={s.status === "in_transit"} />}
          {isOffice && ["planned", "in_transit", "at_port"].includes(s.status) && <ShipmentStepButton shipmentId={s.id} action="cleared" label="Customs cleared" primary={s.status === "at_port"} />}
          {editable && <LinkButton href={`/supply/shipments/${s.id}/edit`} variant="secondary"><Pencil className="size-4" /> Edit</LinkButton>}
          {isOffice && onTheWay && !(receipts ?? []).length && <CancelShipmentButton shipmentId={s.id} />}
          {isOffice && s.status === "delivered" && !s.costs_final && <FinalizeButton shipmentId={s.id} />}
          {isAdmin && s.costs_final && <FinalizeButton shipmentId={s.id} reopen />}
        </div>
      </div>

      {onTheWay && pos.length > 0 && (
        <Card className="mb-6 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-600">When the goods reach the warehouse, receive each purchase order against this shipment so its batches carry the landed cost.</p>
            <div className="flex flex-wrap gap-2">
              {pos.filter((p) => ["approved", "ordered", "in_production", "ready", "partly_received"].includes(p.poStatus)).map((p) => (
                <LinkButton key={p.poId} href={`/supply/orders/${p.poId}/receive?shipment=${s.id}`} className="bg-primary text-on-fill hover:bg-primary-hover">
                  <PackageCheck className="size-4" /> Receive <span className="font-mono text-xs">{p.poNo}</span>
                </LinkButton>
              ))}
            </div>
          </div>
        </Card>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <Card className="overflow-x-auto">
            <div className="border-b border-slate-100 px-4 py-3">
              <h3 className="font-semibold">Goods and landed cost</h3>
              <p className="text-sm text-slate-500">Landed cost per unit = goods at the order&apos;s rate + this line&apos;s share of the costs, divided by its units.</p>
            </div>
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Product</th><th className="px-3 py-2.5 text-right">Units</th><th className="hidden px-3 py-2.5 text-right md:table-cell">Packing list</th>
                  <th className="px-3 py-2.5 text-right">Received</th><th className="px-3 py-2.5 text-right">Goods / unit</th><th className="px-3 py-2.5 text-right">Costs / unit</th><th className="px-4 py-2.5 text-right">Landed / unit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => {
                  const a = aMap.get(r.id);
                  const g = got.get(r.order_line_id);
                  const extraUnit = a ? Number(a.extra_inr) / r.qty : 0;
                  const goodsUnit = Number(a?.goods_unit ?? 0);
                  return (
                    <tr key={r.id}>
                      <td className="px-4 py-2.5">
                        <div className="font-medium">{r.name}</div>
                        <div className="text-xs text-slate-500"><span className="font-mono">{r.sku}</span> · <Link href={`/supply/orders/${r.poId}`} className="font-mono hover:underline">{r.poNo}</Link></div>
                      </td>
                      <td className="tabular px-3 py-2.5 text-right">{qty(r.qty)} {r.unit}</td>
                      <td className="tabular hidden px-3 py-2.5 text-right text-xs text-slate-500 md:table-cell">
                        {r.weight_kg != null ? `${qty(r.weight_kg)} kg` : "— kg"}<br />{r.volume_cbm != null ? `${qty(r.volume_cbm)} CBM` : "— CBM"}
                      </td>
                      <td className="tabular px-3 py-2.5 text-right">{g ? qty(g.recv) : "—"}{g && (g.dmg || g.short) ? <div className="text-xs text-slate-500">{g.dmg ? `${qty(g.dmg)} damaged` : ""}{g.dmg && g.short ? " · " : ""}{g.short ? `${qty(g.short)} short` : ""}</div> : null}</td>
                      <td className="tabular px-3 py-2.5 text-right">{inr(goodsUnit)}</td>
                      <td className="tabular px-3 py-2.5 text-right">{extraUnit ? inr(extraUnit) : "—"}{goodsUnit > 0 && extraUnit > 0 && <div className="text-xs text-slate-400">+{Math.round((extraUnit / goodsUnit) * 1000) / 10}%</div>}</td>
                      <td className="tabular px-4 py-2.5 text-right font-semibold">{inr(a?.landed_unit ?? goodsUnit)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>

          <Card className="overflow-x-auto">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
              <div>
                <h3 className="font-semibold">Costs</h3>
                <p className="text-sm text-slate-500">Amounts without GST. Enter quotes as estimates and change them when the bills come.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {isOffice && active && (costs ?? []).some((c) => !c.supply_bill_id) && <LinkButton href={`/supply/money/bills/new?shipment=${s.id}`} variant="secondary"><FileText className="size-4" /> Enter bill</LinkButton>}
                {editable && <CostButton shipmentId={s.id} vendors={vendors ?? []} lastRate={lastRate} />}
              </div>
            </div>
            {fallback && <div className="border-b border-slate-100 px-4 py-3"><Alert tone="amber">Some costs are spread by weight or volume, but the packing list has none yet, so they are spread by value for now. Enter weights and volumes with Edit.</Alert></div>}
            {(costs ?? []).length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-slate-500">No costs yet: freight, insurance, customs duty, port, clearing agent and transport.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                  <tr><th className="px-4 py-2.5">Cost</th><th className="px-3 py-2.5">Spread</th><th className="px-3 py-2.5 text-right">Amount</th><th className="w-20 px-4 py-2.5" /></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(costs ?? []).map((c) => {
                    const used = usedMap.get(c.id);
                    const by = c.suppliers as unknown as { name: string } | null;
                    const billed = c.supply_bills as unknown as { id: string; bill_no: string } | null;
                    return (
                      <tr key={c.id} className={c.basis ? undefined : "text-slate-500"}>
                        <td className="px-4 py-2.5">
                          <div className="font-medium">{SHIPMENT_COST_TYPE[c.cost_type]}</div>
                          <div className="text-xs text-slate-500">{[by?.name, c.bill_no && `bill ${c.bill_no}`, c.bill_date && date(c.bill_date), c.notes].filter(Boolean).join(" · ")}</div>
                          {billed && <Link href={`/supply/money/bills/${billed.id}`} className="font-mono text-xs text-fuchsia-700 hover:underline">{billed.bill_no}</Link>}
                        </td>
                        <td className="px-3 py-2.5">
                          {c.basis ? <>{COST_BASIS[c.basis]}{used && used !== c.basis && <div className="text-xs text-amber-700">now {COST_BASIS[used].toLowerCase()}</div>}</> : <span className="text-xs">Not added (input credit)</span>}
                        </td>
                        <td className="tabular px-3 py-2.5 text-right">
                          <span className="font-semibold">{inr(c.amount_inr)}</span>
                          {c.currency !== "INR" && <div className="text-xs text-slate-500">{CURRENCY_SIGN[c.currency]}{Number(c.amount_fc).toLocaleString("en-IN")} × ₹{Number(c.exchange_rate)}</div>}
                          {c.is_estimate && <div><Badge tone="amber">Estimate</Badge></div>}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {editable && !billed && (
                            <span className="inline-flex gap-1">
                              <CostButton shipmentId={s.id} vendors={vendors ?? []} lastRate={lastRate} cost={{ ...c, amount_fc: Number(c.amount_fc), exchange_rate: c.exchange_rate != null ? Number(c.exchange_rate) : null } as CostRow} />
                              <DeleteCostButton costId={c.id} />
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="overflow-hidden">
            <div className="hero-blue px-5 py-4 text-white">
              <div className="text-sm opacity-80">Landed value</div>
              <div className="tabular text-2xl font-semibold">{inr(goods + totalCosts)}</div>
              <div className="text-sm opacity-90">{goods > 0 && totalCosts > 0 ? `costs add ${Math.round((totalCosts / goods) * 1000) / 10}% to the goods` : "goods only, no costs yet"}</div>
            </div>
            <dl className="tabular space-y-1.5 p-5 text-sm">
              <R k="Goods" v={inr(goods)} />
              <R k="Costs" v={inr(totalCosts)} />
              {igst.length > 0 && <R k="Import IGST (credit)" v={inr(igst.reduce((t, c) => t + Number(c.amount_inr), 0))} />}
              <R k="Cost status" v={s.costs_final ? "Final" : spread.length === 0 ? "No costs yet" : estimates ? "Has estimates" : "Bills entered"} />
              {s.finalized_at && <R k="Final since" v={dateTime(s.finalized_at)} />}
            </dl>
            {isOffice && s.status === "delivered" && !s.costs_final && (estimates || fallback) && (
              <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">To mark costs final, replace estimates with bill amounts{fallback ? " and enter the packing list's weights / volumes" : ""}.</p>
            )}
            {isOffice && onTheWay && (
              <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">Costs can be marked final once every unit is received.</p>
            )}
          </Card>

          {(receipts ?? []).length > 0 && (
            <Card className="p-5">
              <h3 className="mb-2 font-semibold">Goods receipts</h3>
              <ul className="divide-y divide-slate-100 text-sm">
                {(receipts ?? []).map((r) => (
                  <li key={r.id} className="py-2">
                    <Link href={`/supply/orders/${r.order_id}`} className="font-mono text-xs font-medium hover:underline">{r.grn_no}</Link>
                    <span className="block text-xs text-slate-500">{date(r.received_on)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card className="p-5">
            <h3 className="mb-2 font-semibold">History</h3>
            <ol className="space-y-2 text-sm">
              {(events ?? []).map((e) => (
                <li key={e.id}>
                  <Badge tone={SHIPMENT_STATUS[e.status]?.tone ?? "slate"}>{SHIPMENT_STATUS[e.status]?.label ?? e.status}</Badge>
                  <div className="mt-0.5 text-xs text-slate-500">{dateTime(e.created_at)} · {uMap.get(e.created_by ?? "") ?? "—"}{e.note ? ` · ${e.note}` : ""}</div>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}

function R({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between"><dt className="text-slate-500">{k}</dt><dd className="font-medium">{v}</dd></div>;
}
