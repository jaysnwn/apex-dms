import Link from "next/link";
import type { Metadata } from "next";
import { Banknote, FileText, Plus } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, inr } from "@/lib/format";
import { todayIST } from "@/lib/gst";
import { CURRENCY_SIGN, SUPPLY_BILL_KIND, SUPPLY_BILL_STATUS, SUPPLY_PAY_METHOD } from "@/lib/status";
import { Badge, Card, cn } from "@/components/ui";
import { LinkButton } from "@/components/chip";

export const metadata: Metadata = { title: "Bills & payments" };

const VIEWS = [
  { key: "open", label: "To pay" },
  { key: "paid", label: "Paid bills" },
  { key: "payments", label: "Payments" },
  { key: "cancelled", label: "Cancelled" },
] as const;

const fc = (cur: string, v: number | null) => `${CURRENCY_SIGN[cur]}${Number(v ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export default async function SupplyMoneyPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  await requireRole("super_admin", "manager");
  const { view: v } = await searchParams;
  const view = VIEWS.find((x) => x.key === v)?.key ?? "open";
  const supabase = await createClient();
  const [{ data: bills }, { data: pays }, { data: suppliers }] = await Promise.all([
    supabase.from("supply_bill_balances").select("*").order("due_date").limit(1000),
    supabase.from("supply_payment_balances").select("*").order("payment_date", { ascending: false }).limit(1000),
    supabase.from("suppliers").select("id, name"),
  ]);
  const sName = new Map((suppliers ?? []).map((s) => [s.id as string, s.name as string]));
  const today = todayIST();

  // Per supplier and currency: owed, overdue, advances not used.
  type Sum = { supplier: string; currency: string; owed: number; owedInr: number; overdue: number; advance: number };
  const sums = new Map<string, Sum>();
  const key = (s: string, c: string) => `${s}:${c}`;
  for (const b of bills ?? []) {
    if (b.status !== "open" || Number(b.balance_fc) <= 0) continue;
    const k = key(b.supplier_id, b.currency);
    const cur = sums.get(k) ?? { supplier: b.supplier_id, currency: b.currency, owed: 0, owedInr: 0, overdue: 0, advance: 0 };
    cur.owed += Number(b.balance_fc); cur.owedInr += Number(b.balance_inr);
    if (b.due_date < today) cur.overdue += Number(b.balance_fc);
    sums.set(k, cur);
  }
  for (const p of pays ?? []) {
    if (p.status !== "paid" || Number(p.unallocated_fc) <= 0) continue;
    const k = key(p.supplier_id, p.currency);
    const cur = sums.get(k) ?? { supplier: p.supplier_id, currency: p.currency, owed: 0, owedInr: 0, overdue: 0, advance: 0 };
    cur.advance += Number(p.unallocated_fc);
    sums.set(k, cur);
  }
  const owedInr = [...sums.values()].reduce((t, s) => t + s.owedInr, 0);
  const fxTotal = (pays ?? []).filter((p) => p.status === "paid").reduce((t, p) => t + Number(p.fx_diff), 0);

  const shownBills = (bills ?? []).filter((b) =>
    view === "open" ? b.status === "open" && Number(b.balance_fc) > 0
    : view === "paid" ? b.status === "open" && Number(b.balance_fc) <= 0
    : view === "cancelled" ? b.status === "cancelled" : false);
  const shownPays = (pays ?? []).filter((p) => (view === "payments" ? p.status === "paid" : view === "cancelled" ? p.status === "cancelled" : false));

  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Card className="p-4"><div className="text-sm text-slate-500">To pay (at bill rates)</div><div className="tabular text-2xl font-semibold">{inr(owedInr, { decimals: false })}</div></Card>
        <Card className="p-4"><div className="text-sm text-slate-500">Advances not yet used</div><div className="tabular text-lg font-semibold">{[...sums.values()].filter((s) => s.advance > 0).map((s) => fc(s.currency, s.advance)).join(" · ") || "—"}</div></Card>
        <Card className="p-4"><div className="text-sm text-slate-500">Exchange {fxTotal > 0 ? "loss" : "gain"} so far</div><div className={cn("tabular text-2xl font-semibold", fxTotal > 0 ? "text-red-700" : fxTotal < 0 ? "text-green-700" : "")}>{inr(Math.abs(fxTotal), { decimals: false })}</div></Card>
      </div>

      {sums.size > 0 && (
        <Card className="mb-6 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
              <tr><th className="px-4 py-2.5">Supplier</th><th className="px-3 py-2.5 text-right">To pay</th><th className="px-3 py-2.5 text-right">Overdue</th><th className="px-3 py-2.5 text-right">Advance</th><th className="px-4 py-2.5" /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {[...sums.values()].sort((a, b) => b.owedInr - a.owedInr).map((s) => (
                <tr key={key(s.supplier, s.currency)}>
                  <td className="px-4 py-2.5 font-medium">{sName.get(s.supplier) ?? "—"}<span className="ml-1 text-xs text-slate-500">{s.currency}</span></td>
                  <td className="tabular px-3 py-2.5 text-right">{s.owed ? fc(s.currency, s.owed) : "—"}</td>
                  <td className="tabular px-3 py-2.5 text-right">{s.overdue ? <span className="text-red-700">{fc(s.currency, s.overdue)}</span> : "—"}</td>
                  <td className="tabular px-3 py-2.5 text-right">{s.advance ? fc(s.currency, s.advance) : "—"}</td>
                  <td className="px-4 py-2.5 text-right"><Link href={`/supply/money/payments/new?supplier=${s.supplier}`} className="text-xs font-semibold text-fuchsia-700 hover:underline">Pay</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {VIEWS.map((x) => (
            <Link key={x.key} href={x.key === "open" ? "/supply/money" : `/supply/money?view=${x.key}`}
              className={cn("rounded-full border px-3 py-1 text-xs font-medium", view === x.key ? "border-primary bg-primary text-on-fill" : "border-slate-300 hover:border-slate-400")}>{x.label}</Link>
          ))}
        </div>
        <div className="flex gap-2">
          <LinkButton href="/supply/money/bills/new" variant="secondary"><FileText className="size-4" /> New bill</LinkButton>
          <LinkButton href="/supply/money/payments/new" className="bg-primary text-on-fill hover:bg-primary-hover"><Plus className="size-4" /> New payment</LinkButton>
        </div>
      </div>

      {view !== "payments" && (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
              <tr><th className="px-4 py-2.5">Bill</th><th className="px-3 py-2.5">Supplier</th><th className="px-3 py-2.5">Status</th><th className="px-3 py-2.5">Due</th><th className="px-3 py-2.5 text-right">Amount</th><th className="px-4 py-2.5 text-right">Left to pay</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shownBills.length === 0 && view !== "cancelled" && (
                <tr><td colSpan={6} className="px-4 py-12 text-center text-slate-500"><FileText className="mx-auto mb-2 size-8 text-slate-300" />No bills here.</td></tr>
              )}
              {shownBills.map((b) => {
                const st = SUPPLY_BILL_STATUS[b.pay_status ?? "unpaid"];
                const late = b.status === "open" && Number(b.balance_fc) > 0 && b.due_date < today;
                return (
                  <tr key={b.bill_id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5"><Link href={`/supply/money/bills/${b.bill_id}`} className="font-mono text-xs font-medium hover:underline">{b.bill_no}</Link><div className="text-xs text-slate-500">{SUPPLY_BILL_KIND[b.kind]}{b.supplier_bill_no ? ` · ${b.supplier_bill_no}` : ""}</div></td>
                    <td className="px-3 py-2.5 font-medium">{sName.get(b.supplier_id) ?? "—"}</td>
                    <td className="px-3 py-2.5"><Badge tone={st.tone}>{st.label}</Badge></td>
                    <td className="px-3 py-2.5">{b.status === "open" && Number(b.balance_fc) > 0 ? <Badge tone={late ? "red" : "blue"}>{late ? "Overdue · " : ""}{date(b.due_date)}</Badge> : <span className="text-slate-500">{date(b.due_date)}</span>}</td>
                    <td className="tabular px-3 py-2.5 text-right">{fc(b.currency, b.amount_fc)}{b.currency !== "INR" && <div className="text-xs text-slate-500">{inr(b.amount_inr, { decimals: false })}</div>}{Number(b.gst_inr) > 0 && <div className="text-xs text-slate-500">+ GST {inr(b.gst_inr, { decimals: false })}</div>}</td>
                    <td className="tabular px-4 py-2.5 text-right font-semibold">{Number(b.balance_fc) > 0 ? fc(b.currency, b.balance_fc) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      {(view === "payments" || view === "cancelled") && (
        <Card className={cn("overflow-x-auto", view === "cancelled" && "mt-6")}>
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
              <tr><th className="px-4 py-2.5">Payment</th><th className="px-3 py-2.5">Supplier</th><th className="px-3 py-2.5">Paid by</th><th className="px-3 py-2.5 text-right">Amount</th><th className="px-4 py-2.5 text-right">Not yet used</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shownPays.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-12 text-center text-slate-500"><Banknote className="mx-auto mb-2 size-8 text-slate-300" />No payments here.</td></tr>
              )}
              {shownPays.map((p) => (
                <tr key={p.payment_id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5"><Link href={`/supply/money/payments/${p.payment_id}`} className="font-mono text-xs font-medium hover:underline">{p.payment_no}</Link><div className="text-xs text-slate-500">{date(p.payment_date)}</div></td>
                  <td className="px-3 py-2.5 font-medium">{sName.get(p.supplier_id) ?? "—"}</td>
                  <td className="px-3 py-2.5 text-slate-600">{SUPPLY_PAY_METHOD[p.method]}{p.reference_no ? <div className="text-xs text-slate-500">{p.reference_no}</div> : null}</td>
                  <td className="tabular px-3 py-2.5 text-right">{fc(p.currency, p.amount_fc)}{p.currency !== "INR" && <div className="text-xs text-slate-500">{inr(p.amount_inr, { decimals: false })} at ₹{Number(p.exchange_rate)}</div>}</td>
                  <td className="tabular px-4 py-2.5 text-right font-semibold">{Number(p.unallocated_fc) > 0 ? fc(p.currency, p.unallocated_fc) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
