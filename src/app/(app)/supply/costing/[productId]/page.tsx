import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { Boxes, PackageCheck } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, inr, qty } from "@/lib/format";
import { CURRENCY_SIGN } from "@/lib/status";
import { Alert, Card, cn } from "@/components/ui";
import { LinkButton } from "@/components/chip";
import { ApplyPriceButton, BomEditor, PlanForm } from "../../costing-actions";
import { loadProductCosts, PART_LABELS, total, type CostParts } from "../../costing-data";

export const metadata: Metadata = { title: "Cost sheet" };

export default async function CostSheetPage({ params }: { params: Promise<{ productId: string }> }) {
  await requireRole("super_admin", "manager");
  const { productId } = await params;
  const supabase = await createClient();
  const { data: p } = await supabase.from("products").select("id, name, sku, item_type, gst_rate, distributor_price, distributor_price_mode, purchase_cost, purchase_cost_mode").eq("id", productId).maybeSingle();
  if (!p || p.item_type) notFound();
  const [costs, { data: parts }, { data: project }, { data: rates }, { data: batches }] = await Promise.all([
    loadProductCosts([productId]),
    supabase.from("bom_lines").select("component_id, qty_per_unit, products!bom_lines_tenant_id_component_id_fkey(id, name, sku, item_type)").eq("product_id", productId),
    supabase.from("packaging_projects").select("id, project_no, name").eq("product_id", productId).neq("status", "cancelled").maybeSingle(),
    supabase.from("exchange_rates").select("currency, rate, rate_date").order("rate_date", { ascending: false }).limit(20),
    supabase.from("stock_batches").select("id, batch_no, source_type, unit_cost, cost_parts, received_on").eq("product_id", productId)
      .in("source_type", ["work_order", "transfer"]).order("received_on", { ascending: false }).order("created_at", { ascending: false }).limit(8),
  ]);
  const c = costs.get(productId)!;
  const lastRate: Record<string, number> = {};
  for (const r of rates ?? []) if (!lastRate[r.currency]) lastRate[r.currency] = Number(r.rate);

  // last price paid for the main part, as a hint for the planning sheet
  const mainPart = (parts ?? [])[0]?.component_id;
  const { data: partLines } = mainPart
    ? await supabase.from("supply_order_lines").select("unit_price, supply_orders!inner(po_no, currency, status, order_date, created_at)").eq("product_id", mainPart)
        .neq("supply_orders.status", "cancelled").limit(50)
    : { data: [] as never[] };
  type PL = { unit_price: number; supply_orders: { po_no: string; currency: string; order_date: string; created_at: string } };
  const lastLine = ((partLines ?? []) as unknown as PL[])
    .sort((a, b) => (b.supply_orders.order_date + b.supply_orders.created_at).localeCompare(a.supply_orders.order_date + a.supply_orders.created_at))[0];
  const hint = lastLine ? { price: Number(lastLine.unit_price), currency: lastLine.supply_orders.currency, poNo: lastLine.supply_orders.po_no } : null;

  const gst = Number(p.gst_rate);
  const margin = c.plan?.marginPct ?? null;
  const plannedTotal = c.planned ? total(c.planned) : null;
  const actualTotal = c.actual ? c.actual.unitCost : null;
  const priceNow = p.distributor_price_mode === "inclusive" ? Number(p.distributor_price) / (1 + gst / 100) : Number(p.distributor_price);
  const bomRows = (parts ?? []).map((b) => ({ product: b.products as unknown as { id: string; name: string; sku: string; item_type: string | null }, qty: String(Number(b.qty_per_unit)) }));
  const col = (parts: CostParts | null, key: keyof CostParts) => (parts ? inr(parts[key]) : "—");

  return (
    <>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold">{p.name}</h2>
          <p className="mt-1 text-sm text-slate-600"><span className="font-mono">{p.sku}</span> · GST {gst}% · distributor price now {priceNow > 0 ? `${inr(priceNow)} without GST` : "not set"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <LinkButton href={`/supply/packing/new?product=${productId}`} variant="secondary"><PackageCheck className="size-4" /> Record packing</LinkButton>
          {project
            ? <LinkButton href={`/supply/packaging/${project.id}`} variant="secondary"><Boxes className="size-4" /> Packaging</LinkButton>
            : <LinkButton href={`/supply/packaging/new?product=${productId}`} variant="secondary"><Boxes className="size-4" /> Start packaging</LinkButton>}
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          {/* Cost build-up */}
          <Card className="overflow-x-auto">
            <div className="border-b border-slate-100 px-4 py-3">
              <h3 className="font-semibold">Cost per unit</h3>
              <p className="text-sm text-slate-500">Without GST. Actual is the newest packed or transferred batch{c.actual ? <> (<span className="font-mono">{c.actual.batchNo}</span>{c.actual.receivedOn ? `, ${date(c.actual.receivedOn)}` : ""})</> : ""}.</p>
            </div>
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <tr><th className="px-4 py-2.5">Step</th><th className="px-3 py-2.5 text-right">Planned</th><th className="px-4 py-2.5 text-right">Actual</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {PART_LABELS.map(([k, label]) => (
                  <tr key={k}>
                    <td className="px-4 py-2.5">{label}{k === "goods" && c.plan?.unitPrice != null && c.plan.currency !== "INR" && <div className="text-xs text-slate-500">{CURRENCY_SIGN[c.plan.currency]}{c.plan.unitPrice} × ₹{c.plan.rate}</div>}</td>
                    <td className="tabular px-3 py-2.5 text-right">{col(c.planned, k)}</td>
                    <td className="tabular px-4 py-2.5 text-right">{col(c.actual?.parts ?? null, k)}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-semibold">
                  <td className="px-4 py-2.5">Cost</td>
                  <td className="tabular px-3 py-2.5 text-right">{plannedTotal != null ? inr(plannedTotal) : "—"}</td>
                  <td className="tabular px-4 py-2.5 text-right">{actualTotal != null ? inr(actualTotal) : "—"}{actualTotal != null && plannedTotal ? <div className={cn("text-xs font-normal", actualTotal > plannedTotal ? "text-red-700" : "text-green-700")}>{actualTotal > plannedTotal ? "+" : "−"}{inr(Math.abs(actualTotal - plannedTotal))} vs plan</div> : null}</td>
                </tr>
                <tr>
                  <td className="px-4 py-2.5">Our margin {margin != null ? `${margin}%` : ""}</td>
                  <td className="tabular px-3 py-2.5 text-right">{margin != null && plannedTotal != null ? inr(plannedTotal * margin / 100) : "—"}</td>
                  <td className="tabular px-4 py-2.5 text-right">{margin != null && actualTotal != null ? inr(actualTotal * margin / 100) : "—"}</td>
                </tr>
                <tr className="font-semibold">
                  <td className="px-4 py-2.5">Distributor price</td>
                  <td className="tabular px-3 py-2.5 text-right">{margin != null && plannedTotal != null ? inr(plannedTotal * (1 + margin / 100)) : "—"}</td>
                  <td className="tabular px-4 py-2.5 text-right">{margin != null && actualTotal != null ? inr(actualTotal * (1 + margin / 100)) : "—"}</td>
                </tr>
                <tr className="text-slate-600">
                  <td className="px-4 py-2.5">With GST {gst}%</td>
                  <td className="tabular px-3 py-2.5 text-right">{margin != null && plannedTotal != null ? inr(plannedTotal * (1 + margin / 100) * (1 + gst / 100)) : "—"}</td>
                  <td className="tabular px-4 py-2.5 text-right">{margin != null && actualTotal != null ? inr(actualTotal * (1 + margin / 100) * (1 + gst / 100)) : "—"}</td>
                </tr>
              </tbody>
            </table>
            {margin != null && (plannedTotal || actualTotal) ? (
              <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-4 py-3">
                {plannedTotal ? <ApplyPriceButton productId={productId} cost={Math.round(plannedTotal * 10000) / 10000} marginPct={margin} price={Math.round(plannedTotal * (1 + margin / 100) * 100) / 100} label="Use planned price" /> : null}
                {actualTotal ? <ApplyPriceButton productId={productId} cost={actualTotal} marginPct={margin} price={Math.round(actualTotal * (1 + margin / 100) * 100) / 100} label="Use actual price" /> : null}
              </div>
            ) : (
              <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500">Enter the margin in the planning sheet to work out the distributor price.</p>
            )}
          </Card>

          {/* Made of */}
          <Card className="p-5">
            <h3 className="font-semibold">Made of</h3>
            <p className="mb-3 text-sm text-slate-500">What one product uses. Packing takes these from the packing warehouse.</p>
            <h4 className="mb-2 text-sm font-medium text-slate-700">Parts</h4>
            <BomEditor productId={productId} initial={bomRows} />
            <h4 className="mb-2 mt-5 text-sm font-medium text-slate-700">Packaging</h4>
            {c.packaging.length === 0 ? (
              <p className="text-sm text-slate-500">No packaging pieces yet.{project ? <> Add them on <Link href={`/supply/packaging/${project.id}`} className="font-medium text-fuchsia-700 underline">{project.name}</Link>.</> : <> <Link href={`/supply/packaging/new?product=${productId}`} className="font-medium text-fuchsia-700 underline">Start its packaging project</Link>.</>}</p>
            ) : (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
                {c.packaging.map((x) => (
                  <li key={x.itemId} className="flex items-center justify-between gap-3 px-3 py-2">
                    <Link href={`/supply/packaging/items/${x.itemId}`} className="font-medium hover:underline">{x.name}</Link>
                    <span className="tabular text-right text-xs text-slate-500">
                      {qty(x.perProduct)} per product × {x.unitInr != null ? inr(x.unitInr) : "no price"}
                      <span className="block">{x.source === "quote" ? "chosen quote" : x.source === "cost" ? "last cost" : "choose a quote"}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {bomRows.length === 0 && c.packaging.length > 0 && <div className="mt-3"><Alert tone="amber">Add the bare unit as a part, or packing will use only the packaging.</Alert></div>}
          </Card>

          {/* Batches */}
          {(batches ?? []).length > 0 && (
            <Card className="overflow-x-auto">
              <div className="border-b border-slate-100 px-4 py-3"><h3 className="font-semibold">Packed and transferred batches</h3></div>
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                  <tr><th className="px-4 py-2.5">Batch</th><th className="hidden px-3 py-2.5 text-right md:table-cell">Product + import</th><th className="hidden px-3 py-2.5 text-right md:table-cell">Packaging + labour</th><th className="hidden px-3 py-2.5 text-right md:table-cell">Freight</th><th className="px-4 py-2.5 text-right">Cost / unit</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(batches ?? []).map((b) => {
                    const cp = (b.cost_parts ?? {}) as Record<string, number>;
                    return (
                      <tr key={b.id}>
                        <td className="px-4 py-2.5"><span className="font-mono text-xs font-medium">{b.batch_no}</span><div className="text-xs text-slate-500">{b.source_type === "work_order" ? "Packed" : "Transferred"}{b.received_on ? ` · ${date(b.received_on)}` : ""}</div></td>
                        <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{inr(Number(cp.goods ?? 0) + Number(cp.import ?? 0))}</td>
                        <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{inr(Number(cp.packaging ?? 0) + Number(cp.labour ?? 0))}</td>
                        <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{inr(Number(cp.freight ?? 0))}</td>
                        <td className="tabular px-4 py-2.5 text-right font-semibold">{inr(Number(b.unit_cost))}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <PlanForm productId={productId} plan={c.plan} lastRate={lastRate} hint={hint} />
        </div>
      </div>
    </>
  );
}
