import Link from "next/link";
import type { Metadata } from "next";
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
import { Chip } from "@/components/chip";
import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "../../../reports/export-button";

export const metadata: Metadata = { title: "Past returns" };

const FILTERS = [
  { key: "", label: "All" },
  { key: "good", label: "Good" },
  { key: "bad", label: "Damaged" },
  { key: "replaced", label: "Replaced" },
];

type Search = { q?: string; show?: string; from?: string; to?: string; brand?: string; retailer?: string };

// Everything that came back, one row per item: which shop, which invoice, what
// state, and what the shop got: credit or a new one. Narrowed to one shop from its page (?retailer=).
export default async function ReturnsPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireRole("super_admin", "manager", "billing");
  const sp = await searchParams;
  const supabase = await createClient();
  const [ctx, picked, { terms }] = await Promise.all([getBrandContext(), pageBrand(sp.brand), getBusinessSettings()]);
  const words = searchWords(sp.q).map((w) => w.replace(/"/g, ""));
  const retailer = /^[0-9a-f-]{36}$/i.test(sp.retailer ?? "") ? sp.retailer! : null;

  const [{ data: rows }, { data: shop }, { count: open }] = await Promise.all([
    allRows(() => {
      let q = supabase.from("returned_items")
        .select("id, credit_note_id, credit_note_no, note_date, retailer_id, shop_name, billing_city, invoice_id, invoice_no, invoice_date, product_id, product_name, sku, unit_code, qty, line_total, condition, problem, replacement_id, replacement_no, given_qty, waiting_qty")
        .order("note_date", { ascending: false }).order("created_at", { ascending: false }).order("id");
      for (const w of words) q = q.or(["shop_name", "product_name", "sku", "credit_note_no", "replacement_no", "invoice_no"].map((c) => `${c}.ilike."%${w}%"`).join(","));
      if (picked) q = q.eq("brand_id", picked.id);
      if (retailer) q = q.eq("retailer_id", retailer);
      if (sp.from) q = q.gte("note_date", sp.from);
      if (sp.to) q = q.lte("note_date", sp.to);
      if (sp.show === "good") q = q.eq("condition", "good");
      if (sp.show === "bad") q = q.in("condition", ["damaged", "defective"]);
      if (sp.show === "replaced") q = q.or("given_qty.gt.0,waiting_qty.gt.0");
      if (sp.show === "pending") q = q.gt("waiting_qty", 0);
      return q;
    }),
    retailer ? supabase.from("retailers").select("shop_name").eq("id", retailer).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("returned_items").select("id", { count: "exact", head: true }).gt("waiting_qty", 0),
  ]);

  const units = (bad: boolean) => rows.filter((r) => (r.condition === "damaged" || r.condition === "defective") === bad).reduce((s, r) => s + Number(r.qty), 0);
  const value = rows.reduce((s, r) => s + Number(r.line_total), 0);
  const replaced = rows.reduce((s, r) => s + Number(r.given_qty), 0);
  const href = (patch: Partial<Search>) => {
    const n = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, brand: picked?.code, ...patch })) if (v) n.set(k, v);
    return `/sales/returns/past?${n}`;
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((f) => <Chip key={f.key} href={href({ show: f.key })} active={(sp.show ?? "") === f.key}>{f.label}</Chip>)}
          {((open ?? 0) > 0 || sp.show === "pending") && <Chip href={href({ show: "pending" })} active={sp.show === "pending"}>Replacement pending · {open ?? 0}</Chip>}
          {retailer && <Chip href={href({ retailer: undefined })} active>{shop?.shop_name ?? `This ${terms.oneLower}`} only</Chip>}
        </div>
        <ExportButton title={shop ? `Returned items ${shop.shop_name}` : "Returned items"}
          columns={[
            { key: "date", label: "Date" }, { key: "shop", label: terms.one }, { key: "product", label: "Product" }, { key: "sku", label: "Model / SKU" },
            { key: "qty", label: "Qty", type: "num" }, { key: "condition", label: "Condition" }, { key: "problem", label: "Problem" },
            { key: "invoice", label: "Invoice" }, { key: "note", label: "Credit note" }, { key: "swap", label: "Replacement" }, { key: "given", label: "New given", type: "num" }, { key: "waiting", label: "Pending", type: "num" }, { key: "amount", label: "Amount", type: "money" },
          ]}
          rows={rows.map((r) => ({
            date: date(r.note_date), shop: r.shop_name, product: r.product_name, sku: r.sku, qty: r.qty, condition: RETURN_CONDITION[r.condition ?? "not_stocked"].label,
            problem: r.problem, invoice: r.invoice_no, note: r.credit_note_no, swap: r.replacement_no, given: r.given_qty, waiting: r.waiting_qty, amount: r.line_total,
          }))}
          totals={{ qty: units(true) + units(false), given: replaced, waiting: rows.reduce((s, r) => s + Number(r.waiting_qty), 0), amount: value }} />
      </div>
      <form className="mb-3 flex gap-2">
        {sp.show && <input type="hidden" name="show" value={sp.show} />}
        {picked && <input type="hidden" name="brand" value={picked.code} />}
        {retailer && <input type="hidden" name="retailer" value={retailer} />}
        {sp.from && <input type="hidden" name="from" value={sp.from} />}
        {sp.to && <input type="hidden" name="to" value={sp.to} />}
        <Input name="q" defaultValue={sp.q} aria-label="Search past returns" placeholder="Search a shop, product or number" type="search" />
        <Button type="submit" variant="secondary">Search</Button>
      </form>
      <details className="mb-4 text-sm" open={!!(sp.from || sp.to || picked)}>
        <summary className="w-fit cursor-pointer font-medium text-text-2 hover:text-text">Filter by date or brand</summary>
        <div className="mt-3">
          <BrandFilter brands={ctx.brands} current={picked} path="/sales/returns/past" params={sp} label="Returns of" />
          <form className="flex flex-wrap items-center gap-2">
            {sp.q && <input type="hidden" name="q" value={sp.q} />}
            {sp.show && <input type="hidden" name="show" value={sp.show} />}
            {picked && <input type="hidden" name="brand" value={picked.code} />}
            {retailer && <input type="hidden" name="retailer" value={retailer} />}
            <Input name="from" type="date" defaultValue={sp.from} aria-label="From" className="w-40" />
            <span className="text-text-2">to</span>
            <Input name="to" type="date" defaultValue={sp.to} aria-label="To" className="w-40" />
            <Button type="submit" variant="secondary">Show</Button>
          </form>
        </div>
      </details>
      <div className="mb-3 text-sm text-slate-500">
        {rows.length} returned item{rows.length === 1 ? "" : "s"} · {qty(units(false) + units(true))} unit{units(false) + units(true) === 1 ? "" : "s"}, <span className="tabular font-medium text-slate-900">{qty(units(true))}</span> damaged · credit{" "}
        <span className="tabular font-medium text-slate-900">{inr(value, { decimals: false })}</span>{replaced > 0 && <> · <span className="tabular font-medium text-slate-900">{qty(replaced)}</span> replaced</>}
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr>
              <th className="px-4 py-2.5">Product</th><th className="px-3 py-2.5">{terms.one}</th><th className="px-3 py-2.5 text-right">Qty</th><th className="px-3 py-2.5">Condition</th>
              <th className="px-3 py-2.5">Shop got</th><th className="px-4 py-2.5 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && <tr><td colSpan={6}><EmptyState art="box" title={words.length ? "Nothing found" : "No returned items"}>{words.length ? "Try a shorter word, or only the shop's name." : "Items taken back from shops show here."}</EmptyState></td></tr>}
            {rows.map((r) => {
              const c = RETURN_CONDITION[r.condition ?? "not_stocked"];
              return (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5"><div className="font-medium">{r.product_name}</div><div className="font-mono text-xs text-slate-500">{r.sku}</div></td>
                  <td className="px-3 py-2.5"><Link href={`/retailers/${r.retailer_id}`} className="hover:underline">{r.shop_name}</Link><div className="text-xs text-slate-500">{r.billing_city}</div></td>
                  <td className="tabular px-3 py-2.5 text-right">{qty(r.qty)}</td>
                  <td className="px-3 py-2.5"><Badge tone={c.tone}>{c.label}</Badge>{r.problem && <div className="mt-1 text-xs text-slate-500">{r.problem}</div>}</td>
                  <td className="px-3 py-2.5">
                    <Link href={`/sales/returns/${r.replacement_id ?? r.credit_note_id}`} className="font-mono text-xs font-medium hover:underline">{r.replacement_no ?? r.credit_note_no}</Link>
                    <div className="text-xs text-slate-500">{!r.replacement_id ? "Credit note" : Number(r.given_qty) + Number(r.waiting_qty) > 0 ? "Replacement" : "Credit instead"} · {date(r.note_date)}</div>
                    {Number(r.waiting_qty) > 0 && <div className="mt-1"><Badge tone="amber">{qty(r.waiting_qty)} pending</Badge></div>}
                  </td>
                  <td className="tabular px-4 py-2.5 text-right font-medium">{r.replacement_id && !r.credit_note_id ? "—" : inr(r.line_total)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}
