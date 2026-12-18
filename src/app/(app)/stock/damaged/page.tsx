import Link from "next/link";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { allRows } from "@/lib/all-rows";
import { brandScope, getBrandContext, pageBrand } from "@/lib/brand";
import { date, inr, qty } from "@/lib/format";
import { RETURN_CONDITION } from "@/lib/status";
import { warehouseOr } from "@/lib/warehouse-scope";
import { Badge, Card } from "@/components/ui";
import { BrandFilter } from "@/components/brand-filter";
import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "../../reports/export-button";

export const metadata: Metadata = { title: "Damaged products" };

type Back = { id: string; product_id: string; ref: string; note_date: string; retailer_id: string; shop_name: string; qty: number; condition: string | null; problem: string | null };

// What is damaged or has a problem and still here: units in the Rejected ("Damaged
// goods") warehouses. They are not part of the stock that can be sold.
export default async function DamagedPage({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  const { profile } = await requireRole("super_admin", "manager", "billing", "warehouse");
  const sp = await searchParams;
  const [ctx, picked, scope] = await Promise.all([getBrandContext(), pageBrand(sp.brand), brandScope(sp.brand)]);
  const seesCost = profile.role !== "warehouse";
  const canMove = profile.role !== "billing";
  const supabase = await createClient();
  const { data: whs } = await supabase.from("warehouses").select("id, name").eq("purpose", "rejected").or(warehouseOr(scope)).order("name");
  const whName = new Map((whs ?? []).map((w) => [w.id, w.name]));

  const { data: held } = whName.size
    ? await allRows(() => supabase.from("stock_on_hand").select("product_id, warehouse_id, on_hand").in("warehouse_id", [...whName.keys()]).gt("on_hand", 0).order("product_id").order("warehouse_id"))
    : { data: [] };
  const ids = [...new Set(held.map((h) => h.product_id as string))];
  const [{ data: products }, { data: costs }, { data: backs }] = ids.length
    ? await Promise.all([
        allRows(() => supabase.from("catalog").select("id, name, sku, brand_name, unit_code").in("id", ids).in("brand_id", scope).order("id")),
        seesCost ? allRows(() => supabase.from("inventory_valuation").select("product_id, avg_cost").in("product_id", ids).order("product_id")) : Promise.resolve({ data: [] }),
        // Warehouse staff cannot see credit notes: they get no shop names here.
        allRows(() => supabase.from("returned_items").select("id, product_id, credit_note_id, replacement_id, note_date, retailer_id, shop_name, qty, condition, problem")
          .in("product_id", ids).in("condition", ["damaged", "defective"]).order("note_date", { ascending: false }).order("created_at", { ascending: false }).order("id")),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }];
  const pMap = new Map(products.map((p) => [p.id as string, p]));
  const returns = backs.map((b) => ({ ...b, ref: b.replacement_id ?? b.credit_note_id })) as unknown as Back[];
  const cost = new Map(costs.map((c) => [c.product_id as string, Number(c.avg_cost)]));

  const rows = held.filter((h) => pMap.has(h.product_id as string)).map((h) => {
    const p = pMap.get(h.product_id as string)!;
    const units = Number(h.on_hand);
    // the newest returns that make up the units still here
    const from: Back[] = [];
    let seen = 0;
    for (const b of returns) {
      if (b.product_id !== p.id || seen >= units) continue;
      from.push(b);
      seen += Number(b.qty);
    }
    return { id: `${p.id}:${h.warehouse_id}`, productId: p.id as string, warehouseId: h.warehouse_id as string, name: p.name, sku: p.sku, brand: p.brand_name, units, warehouse: whName.get(h.warehouse_id as string) ?? "", value: units * (cost.get(p.id as string) ?? 0), from };
  }).sort((a, b) => b.units - a.units || String(a.name).localeCompare(String(b.name)));
  const units = rows.reduce((s, r) => s + r.units, 0);
  const value = rows.reduce((s, r) => s + r.value, 0);

  return (
    <>
      <BrandFilter brands={ctx.brands} current={picked} path="/stock/damaged" params={sp} label="Damaged products of" />
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-sm text-slate-600">
          Products that came back damaged or with a problem and are still here. They are kept apart from the stock you can sell.
          {seesCost && <> Everything ever returned is under <Link href="/sales/returns/past" className="font-medium underline">Past returns</Link>.</>}
        </p>
        <ExportButton title="Damaged products"
          columns={[{ key: "product", label: "Product" }, { key: "sku", label: "Model / SKU" }, { key: "brand", label: "Brand" }, { key: "units", label: "Units", type: "num" }, { key: "warehouse", label: "Kept in" }, { key: "from", label: "Came back from" }, ...(seesCost ? [{ key: "value", label: "Cost value", type: "money" }] : [])]}
          rows={rows.map((r) => ({ product: r.name, sku: r.sku, brand: r.brand, units: r.units, warehouse: r.warehouse, value: r.value, from: r.from.map((b) => `${qty(b.qty)} ${b.shop_name}${b.problem ? ` (${b.problem})` : ""}`).join("; ") }))}
          totals={seesCost ? { units, value } : { units }} />
      </div>
      <div className="mb-3 text-sm text-slate-500">
        {rows.length} product{rows.length === 1 ? "" : "s"} · <span className="tabular font-medium text-slate-900">{qty(units)}</span> unit{units === 1 ? "" : "s"}{seesCost && <> · cost value <span className="tabular font-medium text-slate-900">{inr(value, { decimals: false })}</span></>}
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Product</th><th className="px-3 py-2.5 text-right">Units</th>{seesCost && <th className="px-3 py-2.5">Came back from</th>}<th className="px-3 py-2.5">Kept in</th>{seesCost && <th className="px-3 py-2.5 text-right">Cost value</th>}{canMove && <th className="px-4 py-2.5"><span className="sr-only">Move</span></th>}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && <tr><td colSpan={6}><EmptyState art="check" title="No damaged products">When a return is marked Damaged or Has a problem, the item shows here.</EmptyState></td></tr>}
            {rows.map((r) => (
              <tr key={r.id} className="align-top hover:bg-slate-50">
                <td className="px-4 py-2.5"><Link href={`/products/${r.productId}`} className="font-medium hover:underline">{r.name}</Link><div className="text-xs text-slate-500"><span className="font-mono">{r.sku}</span> · {r.brand}</div></td>
                <td className="tabular px-3 py-2.5 text-right font-semibold">{qty(r.units)}</td>
                {seesCost && (
                  <td className="px-3 py-2.5">
                    {r.from.length === 0 ? <span className="text-slate-500">Not from a shop return</span> : (
                      <ul className="space-y-1.5">
                        {r.from.map((b) => {
                          const c = RETURN_CONDITION[b.condition ?? "not_stocked"];
                          return (
                            <li key={b.id}>
                              <span className="tabular">{qty(b.qty)}</span> from <Link href={`/sales/returns/${b.ref}`} className="hover:underline">{b.shop_name}</Link> <span className="text-xs text-slate-500">· {date(b.note_date)}</span>
                              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500"><Badge tone={c.tone}>{c.label}</Badge>{b.problem}</div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </td>
                )}
                <td className="px-3 py-2.5 text-slate-600">{r.warehouse}</td>
                {seesCost && <td className="tabular px-3 py-2.5 text-right">{inr(r.value)}</td>}
                {canMove && (
                  <td className="px-4 py-2.5 text-right text-xs whitespace-nowrap">
                    <Link href={`/stock/entry?type=transfer&product=${r.productId}&warehouse=${r.warehouseId}`} className="font-medium text-accent-700 hover:underline">Repaired: back to stock</Link>
                    <br />
                    <Link href={`/stock/entry?type=stock_out&product=${r.productId}&warehouse=${r.warehouseId}`} className="mt-1 inline-block font-medium text-accent-700 hover:underline">Sent away or scrapped</Link>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
