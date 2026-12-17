import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getBusinessSettings } from "@/lib/business";
import { Card } from "@/components/ui";

type Step = { label: string; done: boolean; href: string; hint: string };

// What a business needs before its first invoice. Shown to the office only
// while something is missing; it disappears once every step is done.
export async function ReadyToBill() {
  const supabase = await createClient();
  const { terms, supplyChain } = await getBusinessSettings();
  const [{ data: co }, { data: products }, customers, { data: warehouses }, { data: stock }] = await Promise.all([
    supabase.from("company_settings").select("phone, email, bank_details, logo_path, address, gstin").limit(1).maybeSingle(),
    supabase.from("products").select("id, distributor_price, purchase_cost").is("item_type", null).eq("is_active", true).limit(5000),
    supabase.from("retailers").select("id", { count: "exact", head: true }),
    supabase.from("warehouses").select("id, purpose, site").eq("is_active", true),
    supabase.from("product_stock").select("product_id, available").gt("available", 0).limit(1),
  ]);
  const ps = products ?? [];
  const noPrice = ps.filter((p) => !(Number(p.distributor_price) > 0)).length;
  const noCost = ps.filter((p) => !(Number(p.purchase_cost) > 0)).length;
  const sellSites = new Set((warehouses ?? []).filter((w) => w.purpose == null && w.site).map((w) => w.site as string));
  const rejectSites = new Set((warehouses ?? []).filter((w) => w.purpose === "rejected").map((w) => w.site as string));
  const sitesWithoutRejected = [...sellSites].filter((s) => !rejectSites.has(s));
  const filled = (v: string | null | undefined) => !!v && v.trim().length > 0;

  const steps: Step[] = [
    { label: "Company details on invoices", done: filled(co?.gstin) && filled(co?.address) && filled(co?.phone) && filled(co?.email), href: "/admin/settings", hint: "GSTIN, address, phone and email" },
    { label: "Bank or UPI details", done: filled(co?.bank_details), href: "/admin/settings", hint: "printed on the invoice so customers can pay" },
    { label: "Logo", done: filled(co?.logo_path), href: "/admin/settings", hint: "on invoices and the sign-in page" },
    { label: "Products", done: ps.length > 0, href: "/products", hint: "what you sell" },
    { label: `${terms.one} prices`, done: ps.length > 0 && noPrice === 0, href: "/products", hint: noPrice > 0 ? `${noPrice} product${noPrice === 1 ? "" : "s"} without a price` : "every product has a price" },
    { label: "Cost prices", done: ps.length > 0 && noCost === 0, href: supplyChain ? "/supply/costing?view=all" : "/products", hint: noCost > 0 ? `${noCost} product${noCost === 1 ? "" : "s"} without a cost, so profit cannot be worked out` : "profit can be worked out" },
    { label: terms.many, done: (customers.count ?? 0) > 0, href: "/retailers/new", hint: `at least one ${terms.oneLower} to bill` },
    { label: "Stock to sell", done: (stock ?? []).length > 0, href: "/stock/entry", hint: "opening stock in the selling warehouse" },
  ];
  if (supplyChain) {
    steps.push({ label: "Rejected warehouse at every selling site", done: sitesWithoutRejected.length === 0, href: "/stock/warehouses", hint: sitesWithoutRejected.length > 0 ? `missing at ${sitesWithoutRejected.join(", ")}: damaged stock from a transfer goes there` : "damaged stock has somewhere to go" });
  }
  const left = steps.filter((s) => !s.done).length;
  if (left === 0) return null;

  return (
    <section aria-labelledby="dash-ready">
      <h2 id="dash-ready" className="mb-3 text-sm font-medium text-text-2">Ready to bill · {steps.length - left} of {steps.length} done</h2>
      <Card className="divide-y divide-slate-100">
        {steps.map((s) => (
          <Link key={s.label} href={s.href} className="flex items-start gap-3 px-4 py-3 hover:bg-slate-50">
            {s.done ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-label="Done" /> : <Circle className="mt-0.5 size-4 shrink-0 text-slate-400" aria-label="To do" />}
            <span className="min-w-0">
              <span className={s.done ? "block text-sm text-slate-500" : "block text-sm font-medium text-text"}>{s.label}</span>
              <span className="block text-xs text-slate-500">{s.hint}</span>
            </span>
          </Link>
        ))}
      </Card>
    </section>
  );
}
