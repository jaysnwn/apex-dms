"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Banknote } from "lucide-react";
import { Alert, Button, Card, Input, Label, Select, Textarea, cn } from "@/components/ui";
import { todayIST } from "@/lib/gst";
import { date, inr } from "@/lib/format";
import { CURRENCY_LABEL, CURRENCY_SIGN, SUPPLY_PAY_METHOD } from "@/lib/status";
import { recordSupplyPayment } from "../actions";
import type { BillOrder, MoneySupplier } from "../data";

type Currency = "INR" | "CNY" | "USD";
export type OpenBill = { id: string; billNo: string; supplierId: string; currency: string; rate: number; balanceFc: number; dueDate: string; supplierBillNo: string | null; orderId: string | null };

export function PaymentForm({ suppliers, bills, orders, lastRate, initial }: {
  suppliers: MoneySupplier[];
  bills: OpenBill[];
  orders: BillOrder[];
  lastRate: Record<string, number>;
  initial: { supplierId: string | null; billId: string | null; orderId: string | null };
}) {
  const router = useRouter();
  const initBill = bills.find((b) => b.id === initial.billId) ?? null;
  const initOrder = orders.find((o) => o.id === initial.orderId) ?? null;
  const startSupplier = initBill?.supplierId ?? initOrder?.supplierId ?? initial.supplierId ?? "";
  const startCurrency = (initBill?.currency ?? initOrder?.currency ?? suppliers.find((s) => s.id === startSupplier)?.currency ?? "INR") as Currency;
  const [supplierId, setSupplierId] = useState(startSupplier);
  const [currency, setCurrency] = useState<Currency>(startCurrency);
  const [amount, setAmount] = useState(initBill ? String(initBill.balanceFc) : "");
  const [inrPaid, setInrPaid] = useState(initBill && startCurrency !== "INR" ? String(Math.round(initBill.balanceFc * (lastRate[startCurrency] ?? initBill.rate) * 100) / 100) : "");
  const [method, setMethod] = useState(startCurrency === "INR" ? "bank_transfer" : "tt");
  const [reference, setReference] = useState("");
  const [payDate, setPayDate] = useState(todayIST());
  const [orderId, setOrderId] = useState(initOrder?.id ?? "");
  const [notes, setNotes] = useState("");
  const [alloc, setAlloc] = useState<Record<string, string>>(initBill ? { [initBill.id]: String(initBill.balanceFc) } : {});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const fx = currency !== "INR";
  const amt = Number(amount) || 0;
  const inrAmt = fx ? Number(inrPaid) || 0 : amt;
  const payRate = amt > 0 ? inrAmt / amt : 0;
  const myBills = bills.filter((b) => b.supplierId === supplierId && b.currency === currency);
  const myOrders = orders.filter((o) => o.supplierId === supplierId && o.currency === currency);
  const n = (v: string | undefined) => (v ? Number(v) || 0 : 0);
  const allocated = myBills.reduce((t, b) => t + n(alloc[b.id]), 0);
  const leftOver = Math.round((amt - allocated) * 100) / 100;
  const fxDiff = myBills.reduce((t, b) => t + n(alloc[b.id]) * (payRate - b.rate), 0);

  function chooseSupplier(id: string) {
    setSupplierId(id); setAlloc({}); setOrderId("");
    const s = suppliers.find((x) => x.id === id);
    if (s?.currency) chooseCurrency(s.currency as Currency);
  }
  function chooseCurrency(c: Currency) {
    setCurrency(c); setAlloc({}); setOrderId("");
    setMethod(c === "INR" ? "bank_transfer" : "tt");
  }
  function fillOldest() {
    let left = amt;
    const next: Record<string, string> = {};
    for (const b of [...myBills].sort((a, z) => a.dueDate.localeCompare(z.dueDate))) {
      if (left <= 0) break;
      const take = Math.min(left, b.balanceFc);
      next[b.id] = String(Math.round(take * 100) / 100);
      left -= take;
    }
    setAlloc(next);
  }

  function save() {
    setError(null);
    if (!supplierId) return setError("Choose the supplier.");
    if (!(amt > 0)) return setError("Enter the amount paid.");
    if (fx && !(inrAmt > 0)) return setError("Enter the rupees debited from the bank.");
    for (const b of myBills) {
      if (n(alloc[b.id]) > b.balanceFc + 0.001) return setError(`${b.billNo}: only ${CURRENCY_SIGN[currency]}${b.balanceFc.toLocaleString("en-IN")} is left to pay.`);
    }
    if (leftOver < -0.001) return setError("The bills chosen add up to more than the payment.");
    start(async () => {
      const res = await recordSupplyPayment({
        supplierId, paymentDate: payDate, currency, amount: amt, amountInr: inrAmt, method, reference, orderId: orderId || null, notes,
        allocations: myBills.filter((b) => n(alloc[b.id]) > 0).map((b) => ({ bill_id: b.id, amount: n(alloc[b.id]) })),
      });
      if (res.error) return setError(res.error);
      router.push(`/supply/money/payments/${res.id}?saved=1`);
    });
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
      <div className="space-y-6">
        <Card className="space-y-4 p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor="p-sup">Paid to</Label>
              <Select id="p-sup" value={supplierId} onChange={(e) => chooseSupplier(e.target.value)}>
                <option value="">Choose…</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </div>
            <div>
              <Label>Currency</Label>
              <div className="flex h-10 rounded-lg border border-slate-300 p-0.5 text-sm">
                {(["CNY", "USD", "INR"] as Currency[]).map((c) => (
                  <button key={c} type="button" onClick={() => chooseCurrency(c)} className={cn("flex-1 rounded-md px-2", currency === c ? "bg-primary text-on-fill" : "text-slate-600")}>{CURRENCY_LABEL[c]}</button>
                ))}
              </div>
            </div>
            <div><Label htmlFor="p-amt">Amount paid ({CURRENCY_SIGN[currency]})</Label><Input id="p-amt" type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="tabular" /></div>
            {fx && (
              <div>
                <Label htmlFor="p-inr" hint="from the bank advice">Rupees debited (₹)</Label>
                <Input id="p-inr" type="number" min={0} step="0.01" value={inrPaid} onChange={(e) => setInrPaid(e.target.value)} className="tabular" />
                {amt > 0 && inrAmt > 0 && <p className="mt-1 text-xs text-slate-500">Rate of this payment: ₹{(Math.round(payRate * 10000) / 10000).toLocaleString("en-IN")}{lastRate[currency] ? ` (last rate entered ₹${lastRate[currency]})` : ""}</p>}
              </div>
            )}
            <div>
              <Label htmlFor="p-m">Paid by</Label>
              <Select id="p-m" value={method} onChange={(e) => setMethod(e.target.value)}>
                {Object.entries(SUPPLY_PAY_METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </div>
            <div><Label htmlFor="p-ref" hint="optional">Reference</Label><Input id="p-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder={fx ? "SWIFT / bank ref." : "UTR / cheque no."} /></div>
            <div><Label htmlFor="p-date">Paid on</Label><Input id="p-date" type="date" value={payDate} max={todayIST()} onChange={(e) => setPayDate(e.target.value)} /></div>
            <div>
              <Label htmlFor="p-po" hint="optional">Advance against</Label>
              <Select id="p-po" value={orderId} onChange={(e) => setOrderId(e.target.value)}>
                <option value="">No purchase order (on account)</option>
                {myOrders.map((o) => <option key={o.id} value={o.id}>{o.poNo}</option>)}
              </Select>
            </div>
          </div>
          <div><Label htmlFor="p-notes" hint="optional">Notes</Label><Textarea id="p-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        </Card>

        <Card className="overflow-x-auto">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <div>
              <h3 className="font-semibold">Bills this payment settles</h3>
              <p className="text-sm text-slate-500">Open {CURRENCY_LABEL[currency]} bills of this supplier. Whatever is not used stays as an advance.</p>
            </div>
            {myBills.length > 0 && amt > 0 && <button type="button" className="text-xs font-semibold text-fuchsia-700 hover:underline" onClick={fillOldest}>Oldest first</button>}
          </div>
          {myBills.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-slate-500">{supplierId ? `No open ${CURRENCY_LABEL[currency]} bills: this payment is an advance.` : "Choose the supplier first."}</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <tr><th className="px-4 py-2.5">Bill</th><th className="px-3 py-2.5 text-right">Left to pay</th><th className="px-4 py-2.5">Pay now</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {myBills.map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-2.5"><span className="font-mono text-xs font-medium">{b.billNo}</span><div className="text-xs text-slate-500">{b.supplierBillNo ? `${b.supplierBillNo} · ` : ""}due {date(b.dueDate)}{currency !== "INR" ? ` · at ₹${b.rate}` : ""}</div></td>
                    <td className="tabular px-3 py-2.5 text-right">{CURRENCY_SIGN[currency]}{b.balanceFc.toLocaleString("en-IN")}</td>
                    <td className="px-4 py-2.5"><Input aria-label={`Pay ${b.billNo}`} type="number" min={0} step="0.01" value={alloc[b.id] ?? ""} onChange={(e) => setAlloc((a) => ({ ...a, [b.id]: e.target.value }))} className="tabular h-9 w-32" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      <Card className="overflow-hidden xl:sticky xl:top-6 xl:self-start">
        <div className="hero-blue px-5 py-4 text-white">
          <div className="text-sm text-white/85">Paid</div>
          <div className="tabular text-3xl font-semibold tracking-tight">{inr(inrAmt)}</div>
          <div className="text-xs text-white/85">{fx ? `${CURRENCY_SIGN[currency]}${amt.toLocaleString("en-IN")}` : "in rupees"}</div>
        </div>
        <dl className="tabular space-y-1.5 p-5 text-sm">
          <div className="flex justify-between"><dt className="text-slate-500">Settles bills</dt><dd className="font-medium">{CURRENCY_SIGN[currency]}{allocated.toLocaleString("en-IN")}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-500">{orderId ? "Advance on the order" : "Advance on account"}</dt><dd className="font-medium">{CURRENCY_SIGN[currency]}{Math.max(0, leftOver).toLocaleString("en-IN")}</dd></div>
          {fx && allocated > 0 && <div className="flex justify-between"><dt className="text-slate-500">Exchange {fxDiff > 0 ? "loss" : "gain"}</dt><dd className={cn("font-medium", fxDiff > 0 ? "text-red-700" : "text-green-700")}>{inr(Math.abs(fxDiff))}</dd></div>}
        </dl>
        <div className="space-y-3 border-t border-slate-100 p-5">
          {error && <Alert>{error}</Alert>}
          <Button className="h-11 w-full bg-primary hover:bg-primary-hover" disabled={pending} onClick={save}><Banknote className="size-4" /> {pending ? "Saving…" : "Save payment"}</Button>
        </div>
      </Card>
    </div>
  );
}
