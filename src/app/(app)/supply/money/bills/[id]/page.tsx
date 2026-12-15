import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { Banknote } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, dateTime, inr } from "@/lib/format";
import { CURRENCY_SIGN, SHIPMENT_COST_TYPE, SUPPLY_BILL_KIND, SUPPLY_BILL_STATUS } from "@/lib/status";
import { Alert, Badge, Card, cn } from "@/components/ui";
import { LinkButton } from "@/components/chip";
import { CancelMoneyButton } from "../../money-actions";

export const metadata: Metadata = { title: "Supplier bill" };

export default async function SupplyBillPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  await requireRole("super_admin", "manager");
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: b } = await supabase.from("supply_bill_balances").select("*").eq("bill_id", id).maybeSingle();
  if (!b) notFound();
  const [{ data: bill }, { data: sup }, { data: allocs }, { data: costs }, { data: order }, { data: ship }, { data: people }] = await Promise.all([
    supabase.from("supply_bills").select("notes, created_by, created_at, cancelled_at, cancel_reason").eq("id", id).maybeSingle(),
    supabase.from("suppliers").select("id, name").eq("id", b.supplier_id).maybeSingle(),
    supabase.from("supply_payment_allocations").select("amount_fc, inr_at_bill, inr_at_payment, fx_diff, supply_payments(id, payment_no, payment_date, exchange_rate, status)").eq("bill_id", id),
    supabase.from("shipment_costs").select("id, cost_type, currency, amount_fc, amount_inr").eq("supply_bill_id", id),
    b.order_id ? supabase.from("supply_orders").select("id, po_no").eq("id", b.order_id).maybeSingle() : Promise.resolve({ data: null }),
    b.shipment_id ? supabase.from("shipments").select("id, shipment_no").eq("id", b.shipment_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("tenant_people").select("id, full_name"),
  ]);
  const uMap = new Map((people ?? []).map((u) => [u.id as string, u.full_name as string]));
  const st = SUPPLY_BILL_STATUS[b.pay_status ?? "unpaid"];
  const cur = b.currency;
  const fx = cur !== "INR";
  const f = (v: number | null) => `${CURRENCY_SIGN[cur]}${Number(v ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  const live = (allocs ?? []).filter((a) => (a.supply_payments as unknown as { status: string }).status === "paid");
  const open = b.status === "open" && Number(b.balance_fc) > 0;

  return (
    <>
      {sp.saved && <div className="mb-4"><Alert tone="green">Bill saved.{Number(b.paid_fc) > 0 ? " Advances paid on the order were used for it." : ""}</Alert></div>}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2"><h2 className="font-mono text-lg font-semibold">{b.bill_no}</h2><Badge tone={st.tone}>{st.label}</Badge></div>
          <p className="mt-1 text-sm text-slate-600"><Link href={`/purchases/suppliers/${sup?.id}`} className="font-semibold text-slate-900 hover:underline">{sup?.name}</Link>{b.supplier_bill_no ? ` · their bill ${b.supplier_bill_no}` : ""}</p>
          <p className="text-sm text-slate-500">
            {SUPPLY_BILL_KIND[b.kind]}
            {order && <> · <Link href={`/supply/orders/${order.id}`} className="font-mono hover:underline">{order.po_no}</Link></>}
            {ship && <> · <Link href={`/supply/shipments/${ship.id}`} className="font-mono hover:underline">{ship.shipment_no}</Link></>}
            {" "}· dated {date(b.bill_date)} · due {date(b.due_date)}
          </p>
          {bill?.notes && <p className="text-sm text-slate-500">Notes: {bill.notes}</p>}
          {b.status === "cancelled" && <p className="mt-1 text-sm text-slate-500">Cancelled {dateTime(bill?.cancelled_at ?? null)}: {bill?.cancel_reason}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {open && <LinkButton href={`/supply/money/payments/new?bill=${b.bill_id}`} className="bg-primary text-on-fill hover:bg-primary-hover"><Banknote className="size-4" /> Pay</LinkButton>}
          {b.status === "open" && live.length === 0 && <CancelMoneyButton id={b.bill_id} kind="bill" />}
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          {(costs ?? []).length > 0 && (
            <Card className="overflow-x-auto">
              <div className="border-b border-slate-100 px-4 py-3"><h3 className="font-semibold">Shipment costs on this bill</h3></div>
              <table className="w-full text-sm">
                <tbody className="divide-y divide-slate-100">
                  {(costs ?? []).map((c) => (
                    <tr key={c.id}><td className="px-4 py-2.5">{SHIPMENT_COST_TYPE[c.cost_type]}</td><td className="tabular px-4 py-2.5 text-right">{f(c.amount_fc)}{fx && <div className="text-xs text-slate-500">{inr(c.amount_inr)}</div>}</td></tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
          <Card className="overflow-x-auto">
            <div className="border-b border-slate-100 px-4 py-3"><h3 className="font-semibold">Payments</h3></div>
            {live.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-slate-500">Nothing paid yet.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                  <tr><th className="px-4 py-2.5">Payment</th><th className="px-3 py-2.5 text-right">Amount</th>{fx && <th className="px-4 py-2.5 text-right">Exchange</th>}</tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {live.map((a) => {
                    const p = a.supply_payments as unknown as { id: string; payment_no: string; payment_date: string; exchange_rate: number };
                    const d = Number(a.fx_diff);
                    return (
                      <tr key={p.id}>
                        <td className="px-4 py-2.5"><Link href={`/supply/money/payments/${p.id}`} className="font-mono text-xs font-medium hover:underline">{p.payment_no}</Link><div className="text-xs text-slate-500">{date(p.payment_date)}{fx ? ` · at ₹${Number(p.exchange_rate)}` : ""}</div></td>
                        <td className="tabular px-3 py-2.5 text-right">{f(a.amount_fc)}{fx && <div className="text-xs text-slate-500">{inr(a.inr_at_payment)}</div>}</td>
                        {fx && <td className={cn("tabular px-4 py-2.5 text-right", d > 0 ? "text-red-700" : d < 0 ? "text-green-700" : "")}>{d === 0 ? "—" : `${d > 0 ? "loss" : "gain"} ${inr(Math.abs(d))}`}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Card>
        </div>
        <Card className="overflow-hidden xl:self-start">
          <div className="hero-blue px-5 py-4 text-white">
            <div className="text-sm opacity-80">Left to pay</div>
            <div className="tabular text-2xl font-semibold">{f(b.balance_fc)}</div>
            {fx && <div className="text-sm opacity-90">{inr(b.balance_inr)} at the bill rate</div>}
          </div>
          <dl className="tabular space-y-1.5 p-5 text-sm">
            <R k="Bill" v={f(b.amount_fc)} />
            {fx && <R k="At bill rate" v={`${inr(b.amount_inr)} (₹${Number(b.exchange_rate)})`} />}
            {Number(b.gst_inr) > 0 && <R k="GST (input credit)" v={inr(b.gst_inr)} />}
            {Number(b.gst_inr) > 0 && <R k="Total to pay" v={inr(Number(b.amount_fc) + Number(b.gst_inr))} />}
            <R k="Paid" v={f(b.paid_fc)} />
            {fx && Number(b.fx_diff) !== 0 && <R k={`Exchange ${Number(b.fx_diff) > 0 ? "loss" : "gain"}`} v={inr(Math.abs(Number(b.fx_diff)))} />}
            <R k="Entered by" v={uMap.get(bill?.created_by ?? "") ?? "—"} />
          </dl>
        </Card>
      </div>
    </>
  );
}

function R({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between gap-3"><dt className="text-slate-500">{k}</dt><dd className="text-right font-medium">{v}</dd></div>;
}
