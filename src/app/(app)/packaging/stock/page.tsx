import Link from "next/link";
import type { Metadata } from "next";
import { Boxes } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { qty } from "@/lib/format";
import { Card } from "@/components/ui";

export const metadata: Metadata = { title: "Packaging stock" };

const OPEN = ["approved", "ordered", "in_production", "ready", "partly_received"];

// Every packaging piece: what is in stock and where, what is still to come
// from printers, and how many finished units that packs.
export default async function PackagingStockPage() {
  await requireRole("super_admin");
  const supabase = await createClient();
  const { data: pieces } = await supabase.from("products").select("id, name, sku, unit_code").eq("item_type", "packaging").eq("is_active", true).order("name").limit(2000);
  const ids = (pieces ?? []).map((p) => p.id);
  const [{ data: onHand }, { data: warehouses }, { data: items }, { data: lines }] = ids.length
    ? await Promise.all([
        supabase.from("stock_on_hand").select("product_id, warehouse_id, on_hand").in("product_id", ids),
        supabase.from("warehouses").select("id, name"),
        supabase.from("packaging_items").select("product_id, qty_per_unit, status, packaging_projects(products(name))").in("product_id", ids),
        supabase.from("supply_order_lines").select("product_id, qty, received_qty, short_qty, supply_orders!inner(status)").in("product_id", ids).in("supply_orders.status", OPEN),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }];
  const whName = new Map((warehouses ?? []).map((w) => [w.id as string, w.name as string]));
  const stock = new Map<string, { total: number; at: { name: string; qty: number }[] }>();
  for (const r of onHand ?? []) {
    const n = Number(r.on_hand);
    if (!n) continue;
    const cur = stock.get(r.product_id as string) ?? { total: 0, at: [] };
    cur.total += n;
    cur.at.push({ name: whName.get(r.warehouse_id as string) ?? "Warehouse", qty: n });
    stock.set(r.product_id as string, cur);
  }
  const coming = new Map<string, number>();
  for (const l of lines ?? []) {
    const left = Number(l.qty) - Number(l.received_qty) - Number(l.short_qty);
    if (left > 0) coming.set(l.product_id as string, (coming.get(l.product_id as string) ?? 0) + left);
  }
  const usage = new Map((items ?? []).filter((i) => i.status === "active").map((i) => [i.product_id as string, {
    perUnit: Number(i.qty_per_unit),
    product: (i.packaging_projects as unknown as { products: { name: string } } | null)?.products?.name ?? "",
  }]));

  return (
    <Card className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
          <tr><th className="px-4 py-2.5">Piece</th><th className="px-3 py-2.5 text-right">In stock</th><th className="px-3 py-2.5 text-right">Coming from printers</th><th className="px-4 py-2.5 text-right">Packs</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {(pieces ?? []).length === 0 && (
            <tr><td colSpan={4} className="px-4 py-12 text-center text-slate-500"><Boxes className="mx-auto mb-2 size-8 text-slate-300" />No packaging pieces yet. They are added on a <Link href="/packaging" className="font-medium text-fuchsia-700 underline">packaging project</Link>.</td></tr>
          )}
          {(pieces ?? []).map((p) => {
            const s = stock.get(p.id);
            const u = usage.get(p.id);
            const packs = u && u.perUnit > 0 ? Math.floor((s?.total ?? 0) / u.perUnit) : null;
            return (
              <tr key={p.id} className="hover:bg-slate-50">
                <td className="px-4 py-2.5">
                  <Link href={`/products/${p.id}`} className="font-medium hover:underline">{p.name}</Link>
                  <div className="font-mono text-xs text-slate-500">{p.sku}{u?.product ? ` · for ${u.product}` : ""}</div>
                </td>
                <td className="tabular px-3 py-2.5 text-right">
                  <span className="font-semibold">{qty(s?.total ?? 0)}</span>
                  {s && s.at.length > 0 && <div className="text-xs text-slate-500">{s.at.map((a) => `${a.name} ${qty(a.qty)}`).join(" · ")}</div>}
                </td>
                <td className="tabular px-3 py-2.5 text-right">{coming.get(p.id) ? qty(coming.get(p.id)!) : "—"}</td>
                <td className="tabular px-4 py-2.5 text-right">{packs != null ? <>{qty(packs)} units{u!.perUnit !== 1 && <div className="text-xs text-slate-500">{qty(u!.perUnit)} per unit</div>}</> : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}
