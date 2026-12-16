import Link from "next/link";
import type { Metadata } from "next";
import { Undo2 } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { allRows } from "@/lib/all-rows";
import { getBrandContext, pageBrand } from "@/lib/brand";
import { getBusinessSettings } from "@/lib/business";
import { date, inr, qty } from "@/lib/format";
import { searchWords } from "@/lib/search-words";
import { RETURN_CONDITION } from "@/lib/status";
import { Badge, Button, Card, Input } from "@/components/ui";
import { BrandFilter } from "@/components/brand-filter";
import { Chip, LinkButton } from "@/components/chip";
import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "../../reports/export-button";

export const metadata: Metadata = { title: "Returns" };

const FILTERS = [
  { key: "", label: "All" },
  { key: "good", label: "Good" },
  { key: "bad", label: "Damaged or with a problem" },
];

type Search = { q?: string; show?: string; from?: string; to?: string; brand?: string; retailer?: string };

// Everything that came back, one row per item: which shop, which invoice, what
// state, and the credit given. Narrowed to one shop from its page (?retailer=).
export default async function ReturnsPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireRole("super_admin", "manager", "billing");
  const sp = await searchParams;
  const supabase = await createClient();
  const [ctx, picked, { terms }] = await Promise.all([getBrandContext(), pageBrand(sp.brand), getBusinessSettings()]);
  const words = searchWords(sp.q).map((w) => w.replace(/"/g, ""));
  const retailer = /^[0-9a-f-]{36}$/i.test(sp.retailer ?? "") ? sp.retailer! : null;

  const [{ data: rows }, { data: shop }] = await Promise.all([
    allRows(() => {
      let q = supabase.from("returned_items")
        .select("id, credit_note_id, credit_note_no, note_date, retailer_id, shop_name, billing_city, invoice_id, invoice_no, invoice_date, product_id, product_name, sku, unit_code, qty, line_total, condition, problem")
        .order("note_date", { ascending: false }).order("created_at", { ascending: false }).order("id");
      for (const w of words) q = q.or(["shop_name", "product_name", "sku", "credit_note_no", "invoice_no"].map((c) => `${c}.ilike."%${w}%"`).join(","));
      if (picked) q = q.eq("brand_id", picked.id);
      if (retailer) q = q.eq("retailer_id", retailer);
      if (sp.from) q = q.gte("note_date", sp.from);
      if (sp.to) q = q.lte("note_date", sp.to);
      if (sp.show === "good") q = q.eq("condition", "good");
      if (sp.show === "bad") q = q.in("condition", ["damaged", "defective"]);
      return q;
    }),
    retailer ? supabase.from("retailers").select("shop_name").eq("id", retailer).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  const units = (bad: boolean) => rows.filter((r) => (r.condition === "damaged" || r.condition === "defective") === bad).reduce((s, r) => s + Number(r.qty), 0);
  const value = rows.reduce((s, r) => s + Number(r.line_total), 0);
  const href = (patch: Partial<Search>) => {
    const n = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, brand: picked?.code, ...patch })) if (v) n.set(k, v);
    return `/sales/returns?${n}`;
  };

  return (
    <>
      <BrandFilter brands={ctx.brands} current={picked} path="/sales/returns" params={sp} label="Returns of" />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <LinkButton href={retailer ? `/sales/returns/new?retailer=${retailer}` : "/sales/returns/new"} variant="primary"><Undo2 className="size-4" /> New return</LinkButton>
        <ExportButton title={shop ? `Returned items ${shop.shop_name}` : "Returned items"}
          columns={[
            { key: "date", label: "Date" }, { key: "shop", label: terms.one }, { key: "product", label: "Product" }, { key: "sku", label: "Model / SKU" },
            { key: "qty", label: "Qty", type: "num" }, { key: "condition", label: "Condition" }, { key: "problem", label: "Problem" },
            { key: "invoice", label: "Invoice" }, { key: "note", label: "Credit note" }, { key: "amount", label: "Amount", type: "money" },
          ]}
          rows={rows.map((r) => ({
            date: date(r.note_date), shop: r.shop_name, product: r.product_name, sku: r.sku, qty: r.qty, condition: RETURN_CONDITION[r.condition ?? "not_stocked"].label,
            problem: r.problem, invoice: r.invoice_no, note: r.credit_note_no, amount: r.line_total,
          }))}
          totals={{ qty: units(true) + units(false), amount: value }} />
      </div>
      <form className="mb-3 grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
        {sp.show && <input type="hidden" name="show" value={sp.show} />}
        {picked && <input type="hidden" name="brand" value={picked.code} />}
        {retailer && <input type="hidden" name="retailer" value={retailer} />}
        <Input name="q" defaultValue={sp.q} placeholder="Shop, product, invoice or credit note number" type="search" />
        <Input name="from" type="date" defaultValue={sp.from} aria-label="From" />
        <Input name="to" type="date" defaultValue={sp.to} aria-label="To" />
        <Button type="submit" variant="secondary">Search</Button>
      </form>
      <div className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => <Chip key={f.key} href={href({ show: f.key })} active={(sp.show ?? "") === f.key}>{f.label}</Chip>)}
        {retailer && <Chip href={href({ retailer: undefined })} active>{shop?.shop_name ?? `This ${terms.oneLower}`} only</Chip>}
      </div>
      <div className="mb-3 text-sm text-slate-500">
        {rows.length} returned item{rows.length === 1 ? "" : "s"} · {qty(units(false) + units(true))} unit{units(false) + units(true) === 1 ? "" : "s"}, <span className="tabular font-medium text-slate-900">{qty(units(true))}</span> damaged or with a problem · credit{" "}
        <span className="tabular font-medium text-slate-900">{inr(value, { decimals: false })}</span>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr>
              <th className="px-4 py-2.5">Product</th><th className="px-3 py-2.5">{terms.one}</th><th className="px-3 py-2.5 text-right">Qty</th><th className="px-3 py-2.5">Condition</th>
              <th className="px-3 py-2.5">Credit note</th><th className="px-3 py-2.5">From invoice</th><th className="px-4 py-2.5 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && <tr><td colSpan={7}><EmptyState art="box" title="No returned items">Items taken back from shops show here, with the shop and what was wrong.</EmptyState></td></tr>}
            {rows.map((r) => {
              const c = RETURN_CONDITION[r.condition ?? "not_stocked"];
              return (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5"><div className="font-medium">{r.product_name}</div><div className="font-mono text-xs text-slate-500">{r.sku}</div></td>
                  <td className="px-3 py-2.5"><Link href={`/retailers/${r.retailer_id}`} className="hover:underline">{r.shop_name}</Link><div className="text-xs text-slate-500">{r.billing_city}</div></td>
                  <td className="tabular px-3 py-2.5 text-right">{qty(r.qty)}</td>
                  <td className="px-3 py-2.5"><Badge tone={c.tone}>{c.label}</Badge>{r.problem && <div className="mt-1 text-xs text-slate-500">{r.problem}</div>}</td>
                  <td className="px-3 py-2.5"><Link href={`/sales/returns/${r.credit_note_id}`} className="font-mono text-xs font-medium hover:underline">{r.credit_note_no}</Link><div className="text-xs text-slate-500">{date(r.note_date)}</div></td>
                  <td className="px-3 py-2.5"><Link href={`/sales/invoices/${r.invoice_id}`} className="font-mono text-xs hover:underline">{r.invoice_no}</Link><div className="text-xs text-slate-500">{date(r.invoice_date)}</div></td>
                  <td className="tabular px-4 py-2.5 text-right font-medium">{inr(r.line_total)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}
