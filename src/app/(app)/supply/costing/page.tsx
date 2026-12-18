import Link from "next/link";
import type { Metadata } from "next";
import { Calculator } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { inr } from "@/lib/format";
import { Badge, Card, cn } from "@/components/ui";
import { loadProductCosts, total } from "../costing-data";
import { CostExpenseCategoriesButton } from "../costing-actions";

export const metadata: Metadata = { title: "Product costing" };

const VIEWS = [
  { key: "set", label: "With a cost" },
  { key: "all", label: "All products" },
] as const;

export default async function CostingPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  await requireRole("super_admin", "manager");
  const { view: v } = await searchParams;
  const view = VIEWS.find((x) => x.key === v)?.key ?? "set";
  const supabase = await createClient();
  const { data: products } = await supabase.from("products").select("id, name, sku, retailer_price, retailer_price_mode, gst_rate, brands!inner(supply_chain)")
    .is("item_type", null).eq("is_active", true).eq("brands.supply_chain", true).order("name");
  const [costs, { data: costCats }] = await Promise.all([
    loadProductCosts((products ?? []).map((p) => p.id)),
    supabase.from("expense_categories").select("name").eq("in_product_cost", true).eq("is_active", true).order("sort_order"),
  ]);
  const rows = (products ?? []).map((p) => ({ p, c: costs.get(p.id)! }))
    .filter(({ c }) => view === "all" || c.planned || c.actual);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {VIEWS.map((x) => (
            <Link key={x.key} href={x.key === "set" ? "/supply/costing" : `/supply/costing?view=${x.key}`}
              className={cn("rounded-full border px-3 py-1 text-xs font-medium", view === x.key ? "border-primary bg-primary text-on-fill" : "border-slate-300 hover:border-slate-400")}>
              {x.label}
            </Link>
          ))}
        </div>
      </div>
      <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
        <div className="text-slate-600">
          Pay packing labour and freight between warehouses through <Link href="/expenses" className="font-medium text-fuchsia-700 hover:underline">Expenses</Link>
          {(costCats ?? []).length > 0
            ? <>, under {(costCats ?? []).map((c) => `“${c.name}”`).join(" or ")}. They are already in product cost, so profit leaves them out.</>
            : <>. Add the two categories for it, so profit does not count them twice.</>}
        </div>
        {(costCats ?? []).length === 0 && <CostExpenseCategoriesButton />}
      </Card>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Product</th><th className="px-3 py-2.5 text-right">Planned cost</th><th className="px-3 py-2.5 text-right">Actual cost</th><th className="hidden px-3 py-2.5 text-right md:table-cell">Margin</th><th className="px-4 py-2.5 text-right">Sale price</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && (
              <tr><td colSpan={5} className="px-4 py-12 text-center text-slate-500"><Calculator className="mx-auto mb-2 size-8 text-slate-300" />No product has a cost yet. <Link href="/supply/costing?view=all" className="font-medium text-fuchsia-700 underline">Choose a product</Link> and fill in its planning sheet.</td></tr>
            )}
            {rows.map(({ p, c }) => {
              const planned = c.planned ? total(c.planned) : null;
              const actual = c.actual?.unitCost ?? null;
              const margin = c.plan?.marginPct ?? null;
              const cost = actual ?? planned;
              const suggested = cost && margin != null ? cost * (1 + margin / 100) : null;
              const now = p.retailer_price_mode === "inclusive" ? Number(p.retailer_price) / (1 + Number(p.gst_rate) / 100) : Number(p.retailer_price);
              const off = suggested != null && now > 0 && Math.abs(now - suggested) / suggested > 0.01;
              return (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5"><Link href={`/supply/costing/${p.id}`} className="font-medium hover:underline">{p.name}</Link><div className="font-mono text-xs text-slate-500">{p.sku}</div></td>
                  <td className="tabular px-3 py-2.5 text-right">{planned ? inr(planned) : <span className="text-slate-400">—</span>}</td>
                  <td className="tabular px-3 py-2.5 text-right">{actual ? <span className="font-semibold">{inr(actual)}</span> : <span className="text-slate-400">—</span>}{actual && planned ? <div className={cn("text-xs", actual > planned ? "text-red-700" : "text-green-700")}>{actual > planned ? "+" : "−"}{inr(Math.abs(actual - planned))} vs plan</div> : null}</td>
                  <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{margin != null ? `${margin}%` : <span className="text-slate-400">—</span>}</td>
                  <td className="tabular px-4 py-2.5 text-right">
                    {now > 0 ? inr(now) : <span className="text-slate-400">not set</span>}
                    {suggested != null && <div className="text-xs text-slate-500">from cost {inr(suggested)}</div>}
                    {off && <div className="mt-0.5"><Badge tone="amber" icon={false}>Differs from cost + margin</Badge></div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <p className="mt-3 text-xs text-slate-500">Prices without GST. Actual cost is the newest packed or transferred batch.</p>
    </>
  );
}
