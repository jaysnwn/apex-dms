import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ShoppingCart } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, inr, qty } from "@/lib/format";
import { addDays, todayIST } from "@/lib/gst";
import { CURRENCY_SIGN, ITEM_TYPE, RFQ_STATUS } from "@/lib/status";
import { Alert, Badge, Card } from "@/components/ui";
import { LinkButton } from "@/components/chip";
import { lastRates } from "../../data";
import { AwardButton, CancelRfqButton, RemoveRfqQuoteButton, RfqQuoteButton, type RfqQuoteRow } from "../../quotation-actions";

export const metadata: Metadata = { title: "Request for quotation" };

export default async function RfqPage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole("super_admin", "manager");
  const { id } = await params;
  const supabase = await createClient();
  const { data: r } = await supabase.from("rfqs").select("*, products(id, name, sku, item_type, purchase_cost)").eq("id", id).maybeSingle();
  if (!r) notFound();
  const [{ data: quotes }, { data: suppliers }, rates] = await Promise.all([
    supabase.from("rfq_quotes").select("*, suppliers(name)").eq("rfq_id", id).order("created_at"),
    supabase.from("suppliers").select("id, name, currency").eq("is_active", true).order("name"),
    lastRates(),
  ]);
  const p = r.products as unknown as { id: string; name: string; sku: string; item_type: string | null; purchase_cost: number };
  const today = todayIST();
  const wanted = Number(r.qty);
  const rows = (quotes ?? []).map((q) => {
    const rate = q.currency === "INR" ? 1 : rates[q.currency as string] ?? null;
    const inrUnit = rate != null ? Number(q.unit_price) * rate : null;
    const expired = !!q.valid_until && q.valid_until < today;
    const short = q.moq != null && Number(q.moq) > wanted;
    return { q, name: (q.suppliers as unknown as { name: string }).name, rate, inrUnit, expired, short };
  });
  const priced = rows.filter((x) => x.inrUnit != null && !x.expired);
  const cheapest = priced.length > 1 ? Math.min(...priced.map((x) => x.inrUnit as number)) : null;
  const leads = rows.filter((x) => x.q.lead_days != null && !x.expired).map((x) => Number(x.q.lead_days));
  const fastest = leads.length > 1 ? Math.min(...leads) : null;
  const open = r.status === "open";
  const awarded = rows.find((x) => x.q.id === r.awarded_quote_id);
  const missingRates = [...new Set(rows.filter((x) => x.rate == null).map((x) => x.q.currency as string))];

  return (
    <>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{p.name}</h2>
            <Badge tone={RFQ_STATUS[r.status].tone}>{RFQ_STATUS[r.status].label}</Badge>
          </div>
          <p className="mt-1 text-sm text-slate-600"><span className="font-mono text-xs">{r.rfq_no}</span> · {qty(wanted)} wanted{r.needed_by ? ` by ${date(r.needed_by)}` : ""}</p>
          <p className="text-sm text-slate-500"><Link href={`/products/${p.id}`} className="hover:underline">{p.sku}</Link> · {ITEM_TYPE[p.item_type ?? "finished"]}{Number(p.purchase_cost) > 0 ? ` · cost now ${inr(Number(p.purchase_cost))}` : ""}</p>
          {r.status === "cancelled" && <p className="mt-1 text-sm text-slate-500">Cancelled: {r.cancel_reason}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {awarded && <LinkButton href={`/supply/orders/new?quote=${awarded.q.id}`} className="bg-primary text-on-fill hover:bg-primary-hover"><ShoppingCart className="size-4" /> Order from {awarded.name}</LinkButton>}
          {r.status === "awarded" && <AwardButton rfqId={r.id} quoteId={null} />}
          {open && <RfqQuoteButton rfqId={r.id} suppliers={(suppliers ?? []) as { id: string; name: string; currency: string | null }[]} />}
          {r.status !== "cancelled" && <CancelRfqButton rfqId={r.id} />}
        </div>
      </div>

      {r.notes && <Card className="mb-4 p-4 text-sm text-slate-700 whitespace-pre-line">{r.notes}</Card>}
      {missingRates.length > 0 && <div className="mb-4"><Alert tone="amber">No exchange rate yet for {missingRates.join(", ")}: those quotes are not compared in rupees. Enter one on a purchase order or shipment.</Alert></div>}

      <Card className="overflow-x-auto">
        <div className="border-b border-slate-200 px-4 py-3"><h3 className="font-semibold">Quotes compared</h3><p className="text-xs text-slate-500">In rupees at the latest exchange rate, without GST, freight or duty.</p></div>
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Supplier</th><th className="px-3 py-2.5 text-right">Price</th><th className="px-3 py-2.5 text-right">In ₹</th><th className="hidden px-3 py-2.5 text-right md:table-cell">For {qty(wanted)}</th><th className="px-3 py-2.5 text-right">MOQ</th><th className="px-3 py-2.5 text-right">Lead time</th><th className="hidden px-3 py-2.5 lg:table-cell">Terms</th><th className="px-4 py-2.5"></th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && <tr><td colSpan={8} className="px-4 py-12 text-center text-slate-500">No quotes yet. {open && "Add each supplier's answer as it comes in."}</td></tr>}
            {rows.map((x) => (
              <tr key={x.q.id} className={x.q.id === r.awarded_quote_id ? "bg-emerald-50" : "hover:bg-slate-50"}>
                <td className="px-4 py-2.5">
                  <div className="font-medium">{x.name}</div>
                  <div className="text-xs text-slate-500">{date(x.q.quote_date)}{x.q.valid_until ? ` · valid to ${date(x.q.valid_until)}` : ""}</div>
                  <div className="flex flex-wrap gap-1">
                    {x.q.id === r.awarded_quote_id && <Badge tone="green">Awarded</Badge>}
                    {x.expired && <Badge tone="red">Expired</Badge>}
                    {cheapest != null && x.inrUnit === cheapest && !x.expired && <Badge tone="blue">Lowest price</Badge>}
                    {fastest != null && x.q.lead_days != null && Number(x.q.lead_days) === fastest && !x.expired && <Badge tone="violet" icon={false}>Fastest</Badge>}
                  </div>
                  {x.q.notes && <div className="mt-1 text-xs text-slate-500">{x.q.notes}</div>}
                </td>
                <td className="tabular px-3 py-2.5 text-right">{CURRENCY_SIGN[x.q.currency]}{Number(x.q.unit_price).toLocaleString("en-IN", { maximumFractionDigits: 4 })}</td>
                <td className="tabular px-3 py-2.5 text-right font-semibold">{x.inrUnit != null ? inr(x.inrUnit) : "—"}{x.rate != null && x.q.currency !== "INR" && <div className="text-xs font-normal text-slate-500">at {x.rate}</div>}</td>
                <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{x.inrUnit != null ? inr(x.inrUnit * wanted, { decimals: false }) : "—"}</td>
                <td className="tabular px-3 py-2.5 text-right">{x.q.moq != null ? qty(Number(x.q.moq)) : "—"}{x.short && <div className="text-xs text-red-700">above your quantity</div>}</td>
                <td className="tabular px-3 py-2.5 text-right">{x.q.lead_days != null ? `${x.q.lead_days} days` : "—"}{x.q.lead_days != null && <div className="text-xs text-slate-500">ready {date(addDays(today, Number(x.q.lead_days)))}</div>}</td>
                <td className="hidden px-3 py-2.5 text-xs text-slate-600 lg:table-cell">{x.q.terms ?? "—"}</td>
                <td className="px-4 py-2.5">
                  {open && (
                    <div className="flex items-center justify-end gap-1">
                      {!x.expired && <AwardButton rfqId={r.id} quoteId={x.q.id} supplierName={x.name} />}
                      <RfqQuoteButton rfqId={r.id} suppliers={(suppliers ?? []) as { id: string; name: string; currency: string | null }[]} quote={x.q as unknown as RfqQuoteRow} />
                      <RemoveRfqQuoteButton quoteId={x.q.id} supplierName={x.name} />
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
