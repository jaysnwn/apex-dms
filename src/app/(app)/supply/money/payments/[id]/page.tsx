import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, dateTime, inr } from "@/lib/format";
import { CURRENCY_SIGN, SUPPLY_PAY_METHOD } from "@/lib/status";
import { Alert, Badge, Card, cn } from "@/components/ui";
import { ApplyAdvanceButton, CancelMoneyButton } from "../../money-actions";

export const metadata: Metadata = { title: "Supplier payment" };

export default async function SupplyPaymentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  await requireRole("super_admin", "manager");
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: p } = await supabase.from("supply_payment_balances").select("*").eq("payment_id", id).maybeSingle();
  if (!p) notFound();
  const [{ data: pay }, { data: sup }, { data: allocs }, { data: order }, { data: openBills }, { data: people }] = await Promise.all([
    supabase.from("supply_payments").select("notes, created_by, cancelled_at, cancel_reason").eq("id", id).maybeSingle(),
    supabase.from("suppliers").select("id, name").eq("id", p.supplier_id).maybeSingle(),
    supabase.from("supply_payment_allocations").select("amount_fc, inr_at_bill, inr_at_payment, fx_diff, supply_bills(id, bill_no, supplier_bill_no, exchange_rate)").eq("payment_id", id),
    p.order_id ? supabase.from("supply_orders").select("id, po_no").eq("id", p.order_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("supply_bill_balances").select("bill_id, bill_no, balance_fc").eq("supplier_id", p.supplier_id).eq("currency", p.currency)
      .eq("status", "open").gt("balance_fc", 0).order("due_date"),
    supabase.from("tenant_people").select("id, full_name"),
  ]);
  const uMap = new Map((people ?? []).map((u) => [u.id as string, u.full_name as string]));
  const cur = p.currency;
  const fx = cur !== "INR";
  const f = (v: number | null) => `${CURRENCY_SIGN[cur]}${Number(v ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  const left = Number(p.unallocated_fc);
  const paid = p.status === "paid";

  return (
    <>
      {sp.saved && <div className="mb-4"><Alert tone="green">Payment saved.{left > 0 ? ` ${f(left)} is kept as an advance.` : ""}</Alert></div>}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2"><h2 className="font-mono text-lg font-semibold">{p.payment_no}</h2><Badge tone={paid ? "green" : "slate"}>{paid ? "Paid" : "Cancelled"}</Badge></div>
          <p className="mt-1 text-sm text-slate-600"><Link href={`/purchases/suppliers/${sup?.id}`} className="font-semibold text-slate-900 hover:underline">{sup?.name}</Link></p>
          <p className="text-sm text-slate-500">{date(p.payment_date)} · {SUPPLY_PAY_METHOD[p.method]}{p.reference_no ? ` · ${p.reference_no}` : ""}{order && <> · advance on <Link href={`/supply/orders/${order.id}`} className="font-mono hover:underline">{order.po_no}</Link></>}</p>
          {pay?.notes && <p className="text-sm text-slate-500">Notes: {pay.notes}</p>}
          {!paid && <p className="mt-1 text-sm text-slate-500">Cancelled {dateTime(pay?.cancelled_at ?? null)}: {pay?.cancel_reason}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {paid && left > 0 && (openBills ?? []).length > 0 && (
            <ApplyAdvanceButton paymentId={p.payment_id} currency={cur} left={left}
              bills={(openBills ?? []).map((b) => ({ id: b.bill_id, billNo: b.bill_no, balanceFc: Number(b.balance_fc) }))} />
          )}
          {paid && <CancelMoneyButton id={p.payment_id} kind="payment" />}
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <Card className="overflow-x-auto xl:self-start">
          <div className="border-b border-slate-100 px-4 py-3"><h3 className="font-semibold">Bills it settles</h3></div>
          {(allocs ?? []).length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-slate-500">{paid ? "None yet: the whole payment is an advance." : "None."}</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <tr><th className="px-4 py-2.5">Bill</th><th className="px-3 py-2.5 text-right">Amount</th>{fx && <th className="px-3 py-2.5 text-right">At bill rate</th>}{fx && <th className="px-4 py-2.5 text-right">Exchange</th>}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(allocs ?? []).map((a) => {
                  const b = a.supply_bills as unknown as { id: string; bill_no: string; supplier_bill_no: string | null; exchange_rate: number };
                  const d = Number(a.fx_diff);
                  return (
                    <tr key={b.id}>
                      <td className="px-4 py-2.5"><Link href={`/supply/money/bills/${b.id}`} className="font-mono text-xs font-medium hover:underline">{b.bill_no}</Link>{b.supplier_bill_no && <div className="text-xs text-slate-500">{b.supplier_bill_no}</div>}</td>
                      <td className="tabular px-3 py-2.5 text-right">{f(a.amount_fc)}{fx && <div className="text-xs text-slate-500">{inr(a.inr_at_payment)}</div>}</td>
                      {fx && <td className="tabular px-3 py-2.5 text-right">{inr(a.inr_at_bill)}<div className="text-xs text-slate-500">₹{Number(b.exchange_rate)}</div></td>}
                      {fx && <td className={cn("tabular px-4 py-2.5 text-right", d > 0 ? "text-red-700" : d < 0 ? "text-green-700" : "")}>{d === 0 ? "—" : `${d > 0 ? "loss" : "gain"} ${inr(Math.abs(d))}`}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Card>
        <Card className="overflow-hidden xl:self-start">
          <div className="hero-blue px-5 py-4 text-white">
            <div className="text-sm opacity-80">Paid</div>
            <div className="tabular text-2xl font-semibold">{inr(p.amount_inr)}</div>
            {fx && <div className="text-sm opacity-90">{f(p.amount_fc)} at ₹{Number(p.exchange_rate)}</div>}
          </div>
          <dl className="tabular space-y-1.5 p-5 text-sm">
            <R k="Settles bills" v={f(p.allocated_fc)} />
            <R k="Advance not yet used" v={f(left)} />
            {fx && Number(p.fx_diff) !== 0 && <R k={`Exchange ${Number(p.fx_diff) > 0 ? "loss" : "gain"}`} v={inr(Math.abs(Number(p.fx_diff)))} />}
            <R k="Entered by" v={uMap.get(pay?.created_by ?? "") ?? "—"} />
          </dl>
        </Card>
      </div>
    </>
  );
}

function R({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between gap-3"><dt className="text-slate-500">{k}</dt><dd className="text-right font-medium">{v}</dd></div>;
}
