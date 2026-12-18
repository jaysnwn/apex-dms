import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, dateTime, inr, qty } from "@/lib/format";
import { RETURN_CONDITION } from "@/lib/status";
import { Alert, Badge, Card } from "@/components/ui";
import { DocButtons } from "@/components/doc-buttons";
import { LinkButton } from "@/components/chip";
import { ReplacementActions } from "./replacement-actions";

export const metadata: Metadata = { title: "Return" };

// One return: its credit notes (one per invoice) and what was replaced in it.
// id = any of those credit notes or replacements.
export default async function ReturnPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ new?: string }> }) {
  await requireRole("super_admin", "manager", "billing");
  const { id } = await params;
  const { new: isNew } = await searchParams;
  const supabase = await createClient();
  const [{ data: note }, { data: rep }, { data: instead }] = await Promise.all([
    supabase.from("credit_notes").select("id, return_id, retailer_id, note_date, created_at, created_by").eq("id", id).maybeSingle(),
    supabase.from("replacements").select("id, return_id, retailer_id, replace_date, created_at, created_by").eq("id", id).maybeSingle(),
    // a credit note given later instead of a waiting replacement shows with that replacement
    supabase.from("replacement_lines").select("replacements(id, return_id, retailer_id, replace_date, created_at, created_by)").eq("credit_note_id", id).limit(1).maybeSingle(),
  ]);
  const swap = rep ?? instead?.replacements ?? null;
  const ret = swap ? { ...swap, on: swap.replace_date } : note ? { ...note, on: note.note_date } : null;
  if (!ret) notFound();
  const all = supabase.from("credit_notes").select("id, credit_note_no, invoice_id, grand_total, round_off, reason, status, invoices(invoice_no, invoice_date)").order("credit_note_no");
  const [{ data: notes }, { data: reps }, { data: shop }, { data: bal }, { data: who }] = await Promise.all([
    ret.return_id ? all.eq("return_id", ret.return_id) : all.eq("id", id),
    ret.return_id ? supabase.from("replacements").select("id, replacement_no, note").eq("return_id", ret.return_id).order("replacement_no") : Promise.resolve({ data: [] }),
    supabase.from("retailers").select("shop_name, code, mobile").eq("id", ret.retailer_id).maybeSingle(),
    supabase.from("retailer_balances").select("outstanding, unallocated").eq("retailer_id", ret.retailer_id).maybeSingle(),
    ret.created_by ? supabase.from("tenant_people").select("full_name").eq("id", ret.created_by).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const cols = "id, credit_note_id, credit_note_no, replacement_id, invoice_id, invoice_no, invoice_date, product_id, product_name, sku, unit_code, qty, given_qty, waiting_qty, line_total, condition, problem";
  const repIds = (reps ?? []).map((r) => r.id);
  const [{ data: credited }, { data: swapped }] = await Promise.all([
    supabase.from("returned_items").select(cols).is("replacement_id", null).in("credit_note_id", (notes ?? []).map((n) => n.id)).order("product_name").order("id"),
    repIds.length ? supabase.from("returned_items").select(cols).in("replacement_id", repIds).order("product_name").order("id") : Promise.resolve({ data: [] }),
  ]);
  const laterIds = [...new Set((swapped ?? []).map((s) => s.credit_note_id).filter((x): x is string => !!x))];
  const waitingIds = [...new Set((swapped ?? []).filter((s) => Number(s.waiting_qty) > 0).map((s) => s.product_id as string))];
  const [{ data: later }, { data: free }] = await Promise.all([
    laterIds.length ? supabase.from("credit_notes").select("id, credit_note_no, grand_total").in("id", laterIds) : Promise.resolve({ data: [] }),
    waitingIds.length ? supabase.from("product_stock").select("product_id, available").in("product_id", waitingIds) : Promise.resolve({ data: [] }),
  ]);
  const stock = new Map((free ?? []).map((f) => [f.product_id as string, Number(f.available)]));
  const items = [...(credited ?? []), ...(swapped ?? [])];
  const total = [...(notes ?? []), ...(later ?? [])].reduce((s, n) => s + Number(n.grand_total), 0);
  const units = (want: boolean) => items.filter((i) => (i.condition === "damaged" || i.condition === "defective") === want).reduce((s, i) => s + Number(i.qty), 0);
  const given = (swapped ?? []).reduce((s, i) => s + Number(i.given_qty), 0);
  const waiting = (swapped ?? []).reduce((s, i) => s + Number(i.waiting_qty), 0);
  const hasCredit = (notes ?? []).length + (later ?? []).length > 0;
  const credit = Number(bal?.unallocated ?? 0);
  const bad = units(true);

  return (
    <div className="max-w-5xl space-y-6">
      {isNew && (
        <Alert tone="green">
          Return recorded.{total > 0 ? ` ${inr(total)} credited to ${shop?.shop_name}.` : hasCredit ? " It was given free, so no credit." : ""}
          {given > 0 && ` ${qty(given)} replaced from stock.`}{waiting > 0 && ` ${qty(waiting)} pending: out of stock.`}
          {units(false) > 0 && ` ${qty(units(false))} back in stock.`}{bad > 0 && ` ${qty(bad)} added to the damaged products.`}
        </Alert>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold">Return from <Link href={`/retailers/${ret.retailer_id}`} className="hover:underline">{shop?.shop_name}</Link></h2>
          <p className="text-sm text-slate-500">{date(ret.on)} · entered {dateTime(ret.created_at)}{who?.full_name ? ` by ${who.full_name}` : ""}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {bad > 0 && <LinkButton href="/stock/damaged">Damaged products</LinkButton>}
          <LinkButton href="/sales/returns/new" variant="primary">New return</LinkButton>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-[1fr_280px]">
        <div className="min-w-0 space-y-6">
          {(reps ?? []).map((r) => {
            const lines = (swapped ?? []).filter((i) => i.replacement_id === r.id);
            const open = lines.filter((i) => Number(i.waiting_qty) > 0);
            return (
              <Card key={r.id} className="overflow-hidden">
                <div className="flex flex-col gap-3 border-b border-slate-100 p-5 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex items-center gap-2"><span className="font-mono font-semibold">{r.replacement_no}</span>{open.length > 0 ? <Badge tone="amber">Pending</Badge> : null}</div>
                    <div className="text-sm text-slate-500">Replacement: same product, no charge</div>
                  </div>
                  <DocButtons kind="replacement" id={r.id} size="sm" label="Slip" />
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-left text-xs font-medium text-slate-500"><tr><th className="px-5 py-2">Product</th><th className="px-3 py-2 text-right">Came back</th><th className="px-5 py-2">Given</th></tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {lines.map((i) => {
                        const c = RETURN_CONDITION[i.condition ?? "not_stocked"];
                        const gone = Number(i.qty) - Number(i.given_qty) - Number(i.waiting_qty);
                        return (
                          <tr key={i.id} className="align-top">
                            <td className="px-5 py-2.5">{i.product_name}<div className="font-mono text-xs text-slate-500">{i.sku}</div><div className="text-xs text-slate-500">From <Link href={`/sales/invoices/${i.invoice_id}`} className="font-mono hover:underline">{i.invoice_no}</Link></div>
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500"><Badge tone={c.tone}>{c.label}</Badge>{i.problem}</div></td>
                            <td className="tabular px-3 py-2.5 text-right">{qty(i.qty)} {i.unit_code?.toLowerCase()}</td>
                            <td className="space-y-1 px-5 py-2.5">
                              {Number(i.given_qty) > 0 && <div>{qty(i.given_qty)} new</div>}
                              {Number(i.waiting_qty) > 0 && <div><Badge tone="amber">{qty(i.waiting_qty)} pending</Badge></div>}
                              {gone > 0 && i.credit_note_id && <div>{qty(gone)} credited: <a href={`/api/pdf/credit-note/${i.credit_note_id}`} target="_blank" rel="noopener" className="font-mono text-xs hover:underline">{i.credit_note_no}</a></div>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {r.note && <p className="border-t border-slate-100 px-5 py-3 text-sm text-slate-500">{r.note}</p>}
                {open.length > 0 && (
                  <ReplacementActions id={r.id} waiting={open.map((i) => ({ lineId: i.id as string, name: i.product_name as string, qty: Number(i.waiting_qty), available: Math.max(0, stock.get(i.product_id as string) ?? 0) }))} />
                )}
              </Card>
            );
          })}
          {(notes ?? []).map((n) => {
            const inv = n.invoices as unknown as { invoice_no: string; invoice_date: string } | null;
            return (
              <Card key={n.id} className="overflow-hidden">
                <div className="flex flex-col gap-3 border-b border-slate-100 p-5 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex items-center gap-2"><span className="font-mono font-semibold">{n.credit_note_no}</span>{n.status === "cancelled" && <Badge>Cancelled</Badge>}</div>
                    <div className="text-sm text-slate-500">Against <Link href={`/sales/invoices/${n.invoice_id}`} className="font-mono text-xs hover:underline">{inv?.invoice_no}</Link> of {date(inv?.invoice_date)}</div>
                  </div>
                  <DocButtons kind="credit-note" id={n.id} size="sm" label="Credit note" />
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-left text-xs font-medium text-slate-500"><tr><th className="px-5 py-2">Product</th><th className="px-3 py-2">Condition</th><th className="px-3 py-2 text-right">Qty</th><th className="px-5 py-2 text-right">Amount</th></tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {(credited ?? []).filter((i) => i.credit_note_id === n.id).map((i) => {
                        const c = RETURN_CONDITION[i.condition ?? "not_stocked"];
                        return (
                          <tr key={i.id}>
                            <td className="px-5 py-2.5">{i.product_name}<div className="font-mono text-xs text-slate-500">{i.sku}</div></td>
                            <td className="px-3 py-2.5"><Badge tone={c.tone}>{c.label}</Badge>{i.problem && <div className="mt-1 text-xs text-slate-500">{i.problem}</div>}</td>
                            <td className="tabular px-3 py-2.5 text-right">{qty(i.qty)} {i.unit_code?.toLowerCase()}</td>
                            <td className="tabular px-5 py-2.5 text-right">{inr(i.line_total)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      {Number(n.round_off) !== 0 && <tr><td colSpan={3} className="px-3 pt-2 text-right text-slate-500">Round off</td><td className="tabular px-5 pt-2 text-right text-slate-500">{inr(n.round_off)}</td></tr>}
                      <tr><td colSpan={3} className="px-3 py-2.5 text-right font-semibold">Credit</td><td className="tabular px-5 py-2.5 text-right font-semibold">{inr(n.grand_total)}</td></tr>
                    </tfoot>
                  </table>
                </div>
                {n.reason && <p className="border-t border-slate-100 px-5 py-3 text-sm text-slate-500">{n.reason}</p>}
              </Card>
            );
          })}
        </div>
        <Card className="h-fit p-5">
          <div className="text-sm text-slate-500">Credit given</div>
          <div className="tabular text-3xl font-semibold">{inr(total)}</div>
          {!hasCredit && <p className="mt-1 text-xs text-slate-500">A replacement does not change what the shop owes.</p>}
          <dl className="tabular mt-4 space-y-1.5 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">Shop owes now</dt><dd className="font-medium">{inr(bal?.outstanding ?? 0)}</dd></div>
            {credit > 0 && <div className="flex justify-between"><dt className="text-slate-500">Shop credit now</dt><dd className="font-medium text-emerald-700">{inr(credit)}</dd></div>}
          </dl>
          {credit > 0 && <p className="mt-3 text-xs text-slate-500">Used on the next bill automatically. To give it back in cash or UPI, open the shop and choose Give money back.</p>}
        </Card>
      </div>
    </div>
  );
}
