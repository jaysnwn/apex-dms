"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileText } from "lucide-react";
import { Alert, Button, Card, Input, Label, Select, Textarea, cn } from "@/components/ui";
import { addDays, todayIST } from "@/lib/gst";
import { inr } from "@/lib/format";
import { CURRENCY_LABEL, CURRENCY_SIGN, SHIPMENT_COST_TYPE } from "@/lib/status";
import { saveSupplyBill } from "../actions";
import type { BillOrder, BillShipment, MoneySupplier } from "../data";

type Kind = "goods" | "service" | "other";
type Currency = "INR" | "CNY" | "USD";
const KINDS: { key: Kind; label: string }[] = [
  { key: "goods", label: "Goods (PO)" },
  { key: "service", label: "Shipment costs" },
  { key: "other", label: "Other" },
];

export function BillForm({ suppliers, orders, shipments, lastRate, initial }: {
  suppliers: MoneySupplier[];
  orders: BillOrder[];
  shipments: BillShipment[];
  lastRate: Record<string, number>;
  initial: { kind: Kind; orderId: string | null; shipmentId: string | null };
}) {
  const router = useRouter();
  const [kind, setKind] = useState<Kind>(initial.kind);
  const [orderId, setOrderId] = useState(initial.orderId ?? "");
  const [shipmentId, setShipmentId] = useState(initial.shipmentId ?? "");
  const [costIds, setCostIds] = useState<string[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const startOrder = orders.find((o) => o.id === initial.orderId) ?? null;
  const [currency, setCurrency] = useState<Currency>("INR");
  const [rate, setRate] = useState(startOrder && startOrder.currency !== "INR" ? String(lastRate[startOrder.currency] ?? startOrder.rate) : "");
  const [amount, setAmount] = useState(startOrder ? String(Math.max(0, Math.round((startOrder.totalFc - startOrder.billedFc) * 100) / 100)) : "");
  const [gst, setGst] = useState("");
  const [billNo, setBillNo] = useState("");
  const [billDate, setBillDate] = useState(todayIST());
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const order = orders.find((o) => o.id === orderId) ?? null;
  const ship = shipments.find((s) => s.id === shipmentId) ?? null;
  const chosenCosts = (ship?.costs ?? []).filter((c) => costIds.includes(c.id));

  // What the form shows follows the kind: the PO fixes supplier and currency,
  // the chosen costs fix currency and amount.
  const effSupplier = kind === "goods" ? order?.supplierId ?? "" : supplierId;
  const effCurrency: Currency = kind === "goods" ? ((order?.currency as Currency) ?? "CNY") : kind === "service" ? ((chosenCosts[0]?.currency as Currency) ?? currency) : currency;
  const effAmount = kind === "service" ? chosenCosts.reduce((t, c) => t + c.amountFc, 0) : Number(amount) || 0;
  const fx = effCurrency !== "INR";
  const r = fx ? Number(rate) || 0 : 1;
  const sup = suppliers.find((s) => s.id === effSupplier) ?? null;
  const dueDefault = sup ? addDays(billDate, sup.creditDays) : "";
  const left = order ? Math.round((order.totalFc - order.billedFc) * 100) / 100 : 0;

  const orderOptions = useMemo(() => orders.filter((o) => o.totalFc - o.billedFc > 0 || o.id === initial.orderId), [orders, initial.orderId]);

  function chooseOrder(id: string) {
    setOrderId(id);
    const o = orders.find((x) => x.id === id);
    if (o) {
      setAmount(String(Math.max(0, Math.round((o.totalFc - o.billedFc) * 100) / 100)));
      if (o.currency !== "INR") setRate(String(lastRate[o.currency] ?? o.rate));
    }
  }
  function toggleCost(id: string) {
    const c = ship?.costs.find((x) => x.id === id);
    setCostIds((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      if (next.length === 1 && c) {
        if (c.vendorId) setSupplierId(c.vendorId); else if (!supplierId && ship?.forwarderId) setSupplierId(ship.forwarderId);
        if (c.currency !== "INR") setRate(String(c.rate ?? lastRate[c.currency] ?? ""));
      }
      return next;
    });
  }
  function chooseCurrency(c: Currency) {
    setCurrency(c);
    if (c !== "INR" && !rate && lastRate[c]) setRate(String(lastRate[c]));
  }

  function save() {
    setError(null);
    if (kind === "goods" && !order) return setError("Choose the purchase order.");
    if (kind === "service" && !ship) return setError("Choose the shipment.");
    if (kind === "service" && chosenCosts.length === 0) return setError("Tick the costs this bill is for.");
    if (kind === "service" && new Set(chosenCosts.map((c) => c.currency)).size > 1) return setError("All costs on one bill must be in one currency.");
    if (!effSupplier) return setError("Choose who sent the bill.");
    if (!(effAmount > 0)) return setError("Enter the bill amount.");
    if (kind === "goods" && effAmount > left + 0.001) return setError(`Only ${CURRENCY_SIGN[effCurrency]}${left.toLocaleString("en-IN")} of this order is not yet billed.`);
    if (fx && !(r > 0)) return setError(`Enter the ${CURRENCY_LABEL[effCurrency]} rate of the bill date.`);
    start(async () => {
      const res = await saveSupplyBill({
        supplierId: effSupplier, kind, orderId: kind === "goods" ? orderId : null, shipmentId: kind === "service" ? shipmentId : null,
        costIds, supplierBillNo: billNo, billDate, dueDate: dueDate || null, currency: effCurrency, exchangeRate: fx ? r : 1,
        amount: effAmount, gstInr: fx ? 0 : Number(gst) || 0, notes,
      });
      if (res.error) return setError(res.error);
      router.push(`/supply/money/bills/${res.id}?saved=1`);
    });
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
      <Card className="space-y-4 p-5">
        <div>
          <Label>The bill is for</Label>
          <div className="flex h-10 rounded-lg border border-slate-300 p-0.5 text-sm">
            {KINDS.map((k) => (
              <button key={k.key} type="button" onClick={() => { setKind(k.key); setError(null); }} className={cn("flex-1 rounded-md px-2", kind === k.key ? "bg-primary text-on-fill" : "text-slate-600")}>{k.label}</button>
            ))}
          </div>
        </div>

        {kind === "goods" && (
          <div>
            <Label htmlFor="b-po">Purchase order</Label>
            <Select id="b-po" value={orderId} onChange={(e) => chooseOrder(e.target.value)}>
              <option value="">Choose…</option>
              {orderOptions.map((o) => (
                <option key={o.id} value={o.id}>{o.poNo} · {o.supplierName} · {CURRENCY_SIGN[o.currency]}{(o.totalFc - o.billedFc).toLocaleString("en-IN")} not billed</option>
              ))}
            </Select>
            {order && <p className="mt-1 text-xs text-slate-500">Order {CURRENCY_SIGN[order.currency]}{order.totalFc.toLocaleString("en-IN")} at ₹{order.rate}; billed so far {CURRENCY_SIGN[order.currency]}{order.billedFc.toLocaleString("en-IN")}. Advances paid on this order settle the bill automatically.</p>}
          </div>
        )}

        {kind === "service" && (
          <div>
            <Label htmlFor="b-sh">Shipment</Label>
            <Select id="b-sh" value={shipmentId} onChange={(e) => { setShipmentId(e.target.value); setCostIds([]); }}>
              <option value="">Choose…</option>
              {shipments.map((s) => <option key={s.id} value={s.id}>{s.no} · {s.costs.length} cost{s.costs.length === 1 ? "" : "s"} not billed</option>)}
            </Select>
            {ship && (
              <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200">
                {ship.costs.map((c) => (
                  <label key={c.id} className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span className="flex items-center gap-2">
                      <input type="checkbox" className="size-4" checked={costIds.includes(c.id)} onChange={() => toggleCost(c.id)} />
                      <span>{SHIPMENT_COST_TYPE[c.costType]}{c.isEstimate && <span className="ml-1 text-xs text-amber-700">estimate</span>}{c.vendorId && <span className="block text-xs text-slate-500">{suppliers.find((s) => s.id === c.vendorId)?.name}</span>}</span>
                    </span>
                    <span className="tabular">{CURRENCY_SIGN[c.currency]}{c.amountFc.toLocaleString("en-IN")}</span>
                  </label>
                ))}
              </div>
            )}
            <p className="mt-1 text-xs text-slate-500">The bill confirms these costs: they become actual at the bill&apos;s rate, and the shipment&apos;s landed cost follows.</p>
          </div>
        )}

        {kind !== "goods" && (
          <div>
            <Label htmlFor="b-sup">Billed by</Label>
            <Select id="b-sup" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">Choose…</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          {kind === "other" && (
            <div>
              <Label>Currency</Label>
              <div className="flex h-10 rounded-lg border border-slate-300 p-0.5 text-sm">
                {(["INR", "CNY", "USD"] as Currency[]).map((c) => (
                  <button key={c} type="button" onClick={() => chooseCurrency(c)} className={cn("flex-1 rounded-md px-2", currency === c ? "bg-primary text-on-fill" : "text-slate-600")}>{CURRENCY_LABEL[c]}</button>
                ))}
              </div>
            </div>
          )}
          <div>
            <Label htmlFor="b-amt" hint={kind === "service" ? "total of the costs" : "without GST"}>Amount ({CURRENCY_SIGN[effCurrency]})</Label>
            <Input id="b-amt" type="number" min={0} step="0.01" value={kind === "service" ? String(effAmount || "") : amount} disabled={kind === "service"} onChange={(e) => setAmount(e.target.value)} className="tabular" />
          </div>
          {fx && <div><Label htmlFor="b-rate" hint={`₹ for ${CURRENCY_SIGN[effCurrency]}1 on the bill date`}>Exchange rate</Label><Input id="b-rate" type="number" min={0} step="0.0001" value={rate} onChange={(e) => setRate(e.target.value)} className="tabular" /></div>}
          {kind !== "goods" && !fx && <div><Label htmlFor="b-gst" hint="input credit, not a cost">GST on the bill (₹)</Label><Input id="b-gst" type="number" min={0} step="0.01" value={gst} onChange={(e) => setGst(e.target.value)} className="tabular" /></div>}
          <div><Label htmlFor="b-no" hint="optional">Supplier&apos;s bill no.</Label><Input id="b-no" value={billNo} onChange={(e) => setBillNo(e.target.value)} placeholder={kind === "goods" ? "Commercial invoice no." : ""} /></div>
          <div><Label htmlFor="b-date">Bill date</Label><Input id="b-date" type="date" value={billDate} max={todayIST()} onChange={(e) => setBillDate(e.target.value)} /></div>
          <div><Label htmlFor="b-due" hint={dueDefault ? `default ${dueDefault.split("-").reverse().join("-")}` : "optional"}>Due date</Label><Input id="b-due" type="date" value={dueDate} min={billDate} onChange={(e) => setDueDate(e.target.value)} /></div>
        </div>
        <div><Label htmlFor="b-notes" hint="optional">Notes</Label><Textarea id="b-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      </Card>

      <Card className="overflow-hidden xl:sticky xl:top-6 xl:self-start">
        <div className="hero-blue px-5 py-4 text-white">
          <div className="text-sm text-white/85">Bill value</div>
          <div className="tabular text-3xl font-semibold tracking-tight">{inr(effAmount * r)}</div>
          <div className="text-xs text-white/85">{fx ? `${CURRENCY_SIGN[effCurrency]}${effAmount.toLocaleString("en-IN")} at ₹${r || 0}` : "in rupees"}{!fx && Number(gst) > 0 ? ` · + ${inr(Number(gst))} GST = ${inr(effAmount + Number(gst))} to pay` : ""}</div>
        </div>
        <div className="space-y-3 p-5">
          {sup && <p className="text-sm text-slate-600">From <b>{sup.name}</b></p>}
          {error && <Alert>{error}</Alert>}
          <Button className="h-11 w-full bg-primary hover:bg-primary-hover" disabled={pending} onClick={save}><FileText className="size-4" /> {pending ? "Saving…" : "Save bill"}</Button>
          <p className="text-center text-xs text-slate-400">The rupee value of a bill is at the bill date&apos;s rate; paying at another rate shows an exchange gain or loss.</p>
        </div>
      </Card>
    </div>
  );
}
