import Link from "next/link";
import type { Metadata } from "next";
import { Printer } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, qty } from "@/lib/format";
import { todayIST } from "@/lib/gst";
import { CURRENCY_SIGN, PACKAGING_SAMPLE_KIND, PACKAGING_SAMPLE_STATUS } from "@/lib/status";
import { Badge, Card } from "@/components/ui";

export const metadata: Metadata = { title: "Printers & quotes" };

// Proofs and samples still being checked, then every printer quote, by piece.
// Quotes and samples are added and decided on the piece's page.
export default async function PrintersAndQuotesPage() {
  await requireRole("super_admin");
  const supabase = await createClient();
  const [{ data: samples }, { data: quotes }] = await Promise.all([
    supabase.from("packaging_samples").select("id, item_id, kind, status, received_on, notes, suppliers(name), packaging_versions(version_no)")
      .eq("status", "pending").order("created_at").limit(200),
    supabase.from("packaging_quotes").select("id, item_id, quote_date, currency, qty, unit_price, moq, lead_days, valid_until, is_chosen, suppliers(name)")
      .order("quote_date", { ascending: false }).order("created_at", { ascending: false }).limit(500),
  ]);
  const itemIds = [...new Set([...(samples ?? []), ...(quotes ?? [])].map((r) => r.item_id))];
  const { data: items } = itemIds.length
    ? await supabase.from("packaging_items").select("id, name, packaging_projects(products(name))").in("id", itemIds)
    : { data: [] as never[] };
  const label = new Map((items ?? []).map((i) => [i.id as string, {
    piece: i.name as string,
    product: (i.packaging_projects as unknown as { products: { name: string } } | null)?.products?.name ?? "",
  }]));
  const today = todayIST();

  return (
    <div className="space-y-6">
      <Card className="overflow-x-auto">
        <div className="border-b border-slate-200 px-4 py-3"><h3 className="font-semibold">Proofs and samples being checked</h3></div>
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Piece</th><th className="px-3 py-2.5">What</th><th className="px-3 py-2.5">Printer</th><th className="px-4 py-2.5 text-right">Received</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(samples ?? []).length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-500">Nothing being checked.</td></tr>}
            {(samples ?? []).map((s) => {
              const l = label.get(s.item_id);
              const v = s.packaging_versions as unknown as { version_no: number } | null;
              return (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5"><Link href={`/packaging/items/${s.item_id}`} className="font-medium hover:underline">{l?.piece ?? "Piece"}</Link><div className="text-xs text-slate-500">{l?.product}</div></td>
                  <td className="px-3 py-2.5">{PACKAGING_SAMPLE_KIND[s.kind]}{v ? ` of v${v.version_no}` : ""} <Badge tone={PACKAGING_SAMPLE_STATUS[s.status].tone}>{PACKAGING_SAMPLE_STATUS[s.status].label}</Badge></td>
                  <td className="px-3 py-2.5">{(s.suppliers as unknown as { name: string } | null)?.name ?? "—"}</td>
                  <td className="px-4 py-2.5 text-right">{s.received_on ? date(s.received_on) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      <Card className="overflow-x-auto">
        <div className="border-b border-slate-200 px-4 py-3"><h3 className="font-semibold">Printer quotes</h3><p className="text-xs text-slate-500">Add, choose and order from a quote on the piece&apos;s page.</p></div>
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Piece</th><th className="px-3 py-2.5">Printer</th><th className="px-3 py-2.5 text-right">Price</th><th className="px-3 py-2.5 text-right">Quantity</th><th className="hidden px-3 py-2.5 text-right md:table-cell">Lead time</th><th className="px-4 py-2.5 text-right">Valid to</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(quotes ?? []).length === 0 && (
              <tr><td colSpan={6} className="px-4 py-12 text-center text-slate-500"><Printer className="mx-auto mb-2 size-8 text-slate-300" />No printer quotes yet.</td></tr>
            )}
            {(quotes ?? []).map((q) => {
              const l = label.get(q.item_id);
              const expired = !!q.valid_until && q.valid_until < today;
              return (
                <tr key={q.id} className={q.is_chosen ? "bg-emerald-50" : "hover:bg-slate-50"}>
                  <td className="px-4 py-2.5"><Link href={`/packaging/items/${q.item_id}`} className="font-medium hover:underline">{l?.piece ?? "Piece"}</Link><div className="text-xs text-slate-500">{l?.product}</div></td>
                  <td className="px-3 py-2.5">{(q.suppliers as unknown as { name: string }).name}<div className="flex flex-wrap gap-1 text-xs text-slate-500">{date(q.quote_date)}{q.is_chosen && <Badge tone="green">Chosen</Badge>}{expired && <Badge tone="red">Expired</Badge>}</div></td>
                  <td className="tabular px-3 py-2.5 text-right">{CURRENCY_SIGN[q.currency]}{Number(q.unit_price).toLocaleString("en-IN", { maximumFractionDigits: 4 })}</td>
                  <td className="tabular px-3 py-2.5 text-right">{qty(Number(q.qty))}{q.moq != null && <div className="text-xs text-slate-500">MOQ {qty(Number(q.moq))}</div>}</td>
                  <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{q.lead_days != null ? `${q.lead_days} days` : "—"}</td>
                  <td className="px-4 py-2.5 text-right">{q.valid_until ? date(q.valid_until) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
