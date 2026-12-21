"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ClipboardList, Search, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, Input, Label, Select, Textarea, cn } from "@/components/ui";
import { addDays, todayIST } from "@/lib/gst";
import { inr, qty as fmtQty } from "@/lib/format";
import { CURRENCY_LABEL, CURRENCY_SIGN, ITEM_TYPE } from "@/lib/status";
import { saveSupplyOrder, searchSupplyProducts, type SupplyProduct } from "./actions";
import type { OrderSupplier, OrderWarehouse } from "./data";

type Currency = "CNY" | "USD" | "INR";
export type OrderLine = { product: SupplyProduct; qty: number; price: number; supplierCode: string };

type Props = {
  suppliers: OrderSupplier[];
  warehouses: OrderWarehouse[];
  lastRate: Record<string, { rate: number; date: string; source: string | null }>;
  initial?: {
    orderId: string;
    supplierId: string;
    currency: Currency;
    exchangeRate: number | null;
    rateDate: string | null;
    rateSource: string;
    warehouseId: string | null;
    orderDate: string;
    expectedReady: string | null;
    expectedDispatch: string | null;
    expectedArrival: string | null;
    paymentTerms: string;
    advancePct: number | null;
    notes: string;
    lines: OrderLine[];
  };
  // A new order started from somewhere else (a packaging piece's chosen quote).
  preset?: { supplierId: string; currency: Currency; lines: OrderLine[]; notes: string };
  // "packaging": a printer order made in Packaging (packaging pieces only);
  // "import": an order made in Supply (no packaging pieces).
  kind?: "import" | "packaging";
};

const CURRENCIES: Currency[] = ["CNY", "USD", "INR"];

export function OrderBuilder({ suppliers, warehouses, lastRate, initial, preset, kind = "import" }: Props) {
  const base = kind === "packaging" ? "/packaging/orders" : "/supply/orders";
  const router = useRouter();
  const [supplierId, setSupplierId] = useState(initial?.supplierId ?? preset?.supplierId ?? "");
  const supplier = suppliers.find((s) => s.id === supplierId) ?? null;
  const startCur: Currency = initial?.currency ?? preset?.currency ?? "CNY";
  const [currency, setCurrency] = useState<Currency>(startCur);
  const [rate, setRate] = useState(initial?.exchangeRate ? String(initial.exchangeRate) : lastRate[startCur] ? String(lastRate[startCur].rate) : "");
  const [rateDate, setRateDate] = useState(initial?.rateDate ?? lastRate[startCur]?.date ?? todayIST());
  const [rateSource, setRateSource] = useState(initial?.rateSource ?? lastRate[startCur]?.source ?? "");
  const [warehouseId, setWarehouseId] = useState(initial?.warehouseId ?? warehouses[0]?.id ?? "");
  const [orderDate, setOrderDate] = useState(initial?.orderDate ?? todayIST());
  const [expectedReady, setExpectedReady] = useState(initial?.expectedReady ?? "");
  const [expectedDispatch, setExpectedDispatch] = useState(initial?.expectedDispatch ?? "");
  const [expectedArrival, setExpectedArrival] = useState(initial?.expectedArrival ?? "");
  const [paymentTerms, setPaymentTerms] = useState(initial?.paymentTerms ?? "");
  const [advancePct, setAdvancePct] = useState(initial?.advancePct != null ? String(initial.advancePct) : "");
  const [notes, setNotes] = useState(initial?.notes ?? preset?.notes ?? "");
  const [lines, setLines] = useState<OrderLine[]>(initial?.lines ?? preset?.lines ?? []);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const fx = currency !== "INR";
  const r = fx ? Number(rate) || 0 : 1;
  const sign = CURRENCY_SIGN[currency];
  const totalFc = lines.reduce((t, l) => t + Math.round((l.qty || 0) * (l.price || 0) * 100) / 100, 0);
  const totalInr = Math.round(totalFc * r * 100) / 100;

  function chooseSupplier(id: string) {
    setSupplierId(id);
    const s = suppliers.find((x) => x.id === id);
    if (s?.currency && !initial) chooseCurrency(s.currency as Currency);
    if (s && !initial && !expectedArrival) setExpectedArrival(addDays(orderDate, s.lead_days ?? 30));
  }
  function chooseCurrency(c: Currency) {
    setCurrency(c);
    const last = lastRate[c];
    if (c !== "INR" && last) { setRate(String(last.rate)); setRateDate(last.date); setRateSource(last.source ?? ""); }
  }
  function add(p: SupplyProduct) {
    setError(null);
    setLines((prev) => (prev.some((l) => l.product.id === p.id) ? prev : [...prev, { product: p, qty: 1, price: 0, supplierCode: "" }]));
  }
  const update = (i: number, patch: Partial<OrderLine>) => setLines((p) => p.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  function submit() {
    setError(null);
    if (!supplierId) return setError("Choose a supplier.");
    if (!warehouseId) return setError("Choose where the goods will be received.");
    if (fx && !(Number(rate) > 0)) return setError(`Enter the ${CURRENCY_LABEL[currency]} rate in rupees.`);
    if (lines.length === 0) return setError("Add at least one product.");
    if (lines.some((l) => !(l.qty > 0))) return setError("Every line needs a quantity above zero.");
    if (lines.some((l) => !(l.price >= 0) || Number.isNaN(l.price))) return setError("Every line needs a price.");
    start(async () => {
      const res = await saveSupplyOrder({
        orderId: initial?.orderId ?? null,
        supplierId,
        currency,
        exchangeRate: fx ? Number(rate) : null,
        rateDate: fx ? rateDate : null,
        rateSource,
        warehouseId,
        orderDate,
        expectedReady: expectedReady || null,
        expectedDispatch: expectedDispatch || null,
        expectedArrival: expectedArrival || null,
        paymentTerms,
        advancePct: advancePct === "" ? null : Number(advancePct),
        notes,
        lines: lines.map((l) => ({ product_id: l.product.id, qty: l.qty, unit_price: l.price, supplier_code: l.supplierCode })),
      });
      if (res.error) return setError(res.error);
      router.push(`${base}/${res.id}?saved=1`);
    });
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
      <div className="space-y-6">
        <Card className="p-5">
          <StepTitle n={1} title="Supplier and currency" />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor="supplier">Supplier</Label>
              <Select id="supplier" value={supplierId} onChange={(e) => chooseSupplier(e.target.value)}>
                <option value="">Choose a supplier…</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.country ? ` · ${s.country}` : ""}</option>)}
              </Select>
            </div>
            <div>
              <Label>Currency</Label>
              <div className="flex h-10 rounded-lg border border-slate-300 p-0.5 text-sm">
                {CURRENCIES.map((c) => (
                  <button key={c} type="button" onClick={() => chooseCurrency(c)} className={cn("flex-1 rounded-md px-2", currency === c ? "bg-primary text-on-fill" : "text-slate-600")}>
                    {CURRENCY_LABEL[c]}
                  </button>
                ))}
              </div>
            </div>
            {fx && (
              <div>
                <Label htmlFor="rate" hint={`₹ for ${sign}1`}>Exchange rate</Label>
                <Input id="rate" type="number" min={0} step="0.0001" value={rate} onChange={(e) => setRate(e.target.value)} className="tabular" />
              </div>
            )}
            {fx && (
              <>
                <div>
                  <Label htmlFor="rdate">Rate date</Label>
                  <Input id="rdate" type="date" value={rateDate} max={todayIST()} onChange={(e) => setRateDate(e.target.value)} />
                </div>
                <div>
                  <Label htmlFor="rsrc" hint="optional">Rate source</Label>
                  <Input id="rsrc" value={rateSource} onChange={(e) => setRateSource(e.target.value)} placeholder="Bank, RBI reference, agent" />
                </div>
                <p className="text-xs text-slate-500 sm:col-span-2">The rate is frozen when the order is approved. A later change in the rate does not change this order.</p>
              </>
            )}
          </div>
        </Card>

        <Card className="p-5">
          <StepTitle n={2} title="Products and price" />
          <ProductSearch onAdd={add} kind={kind} />
          {lines.length === 0 ? (
            <div className="mt-4 rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
              Search by name or model number. Imported units, packaging and finished goods can all be ordered.
            </div>
          ) : (
            <div className="mt-4 divide-y divide-slate-100 rounded-lg border border-slate-200">
              {lines.map((l, i) => {
                const lineFc = Math.round((l.qty || 0) * (l.price || 0) * 100) / 100;
                return (
                  <div key={l.product.id} className="grid gap-3 p-3 sm:grid-cols-[1fr_auto]">
                    <div className="min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium">{l.product.name}</div>
                          <div className="text-xs text-slate-500"><span className="font-mono">{l.product.sku}</span> · {ITEM_TYPE[l.product.item_type ?? "finished"]}</div>
                        </div>
                        <button onClick={() => setLines((p) => p.filter((_, j) => j !== i))} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600" aria-label="Remove line">
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                      <div className="mt-2 flex flex-wrap items-end gap-3">
                        <div>
                          <div className="mb-1 text-xs font-medium text-slate-500">Qty ({l.product.unit_code})</div>
                          <Input type="number" min={0} step="any" inputMode="decimal" value={l.qty || ""} onChange={(e) => update(i, { qty: Number(e.target.value) })} className="tabular h-9 w-28" />
                        </div>
                        <div>
                          <div className="mb-1 text-xs font-medium text-slate-500">Price per unit ({sign})</div>
                          <Input type="number" min={0} step="0.0001" value={Number.isNaN(l.price) ? "" : l.price || ""} onChange={(e) => update(i, { price: e.target.value === "" ? NaN : Number(e.target.value) })} className="tabular h-9 w-28" />
                        </div>
                        <div>
                          <div className="mb-1 text-xs font-medium text-slate-500">Supplier&apos;s code</div>
                          <Input value={l.supplierCode} onChange={(e) => update(i, { supplierCode: e.target.value })} className="h-9 w-32" />
                        </div>
                      </div>
                    </div>
                    <div className="tabular text-right text-sm sm:min-w-32">
                      {fx && <div className="text-slate-500">{sign}{lineFc.toLocaleString("en-IN")}</div>}
                      {fx && <div className="text-xs text-slate-500">{inr(Number.isNaN(l.price) ? 0 : (l.price || 0) * r)} per unit</div>}
                      <div className="text-base font-semibold">{inr(lineFc * r)}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      <div className="space-y-6 xl:sticky xl:top-6 xl:self-start">
        <Card className="p-5">
          <StepTitle n={3} title="Dates and terms" />
          <div className="grid gap-4">
            <div>
              <Label htmlFor="wh">Goods are received at</Label>
              {warehouses.length === 0 ? (
                <Alert tone="amber">Add a QC hold (or Receiving) warehouse first, so goods are checked before use.</Alert>
              ) : (
                <Select id="wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}{w.site ? ` · ${w.site}` : ""}</option>)}
                </Select>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="odate">Order date</Label><Input id="odate" type="date" value={orderDate} max={todayIST()} onChange={(e) => setOrderDate(e.target.value)} /></div>
              <div><Label htmlFor="eready" hint="optional">Production done</Label><Input id="eready" type="date" value={expectedReady} onChange={(e) => setExpectedReady(e.target.value)} /></div>
              <div><Label htmlFor="edisp" hint="optional">Dispatch</Label><Input id="edisp" type="date" value={expectedDispatch} onChange={(e) => setExpectedDispatch(e.target.value)} /></div>
              <div><Label htmlFor="earr" hint="optional">Arrival</Label><Input id="earr" type="date" value={expectedArrival} onChange={(e) => setExpectedArrival(e.target.value)} /></div>
            </div>
            <div className="grid grid-cols-[1fr_96px] gap-3">
              <div><Label htmlFor="terms" hint="optional">Payment terms</Label><Input id="terms" value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} placeholder="30% advance, 70% before shipping" /></div>
              <div><Label htmlFor="adv" hint="%">Advance</Label><Input id="adv" type="number" min={0} max={100} value={advancePct} onChange={(e) => setAdvancePct(e.target.value)} className="tabular" /></div>
            </div>
            <div><Label htmlFor="notes" hint="optional">Notes</Label><Textarea id="notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          </div>
        </Card>

        <Card className="overflow-hidden">
          <div className="hero-blue px-5 py-4 text-white">
            <div className="text-sm text-white/85">Order total</div>
            <div className="tabular text-3xl font-semibold tracking-tight">{inr(totalInr)}</div>
            <div className="text-xs text-white/85">
              {fx ? `${sign}${totalFc.toLocaleString("en-IN")} at ₹${r || 0} · ` : ""}{lines.length} product{lines.length === 1 ? "" : "s"} · {fmtQty(lines.reduce((s, l) => s + (l.qty || 0), 0))} units
            </div>
          </div>
          <div className="space-y-3 p-5">
            {supplier && <p className="text-sm text-slate-600">To <b>{supplier.name}</b>{supplier.country ? ` (${supplier.country})` : ""}</p>}
            {error && <Alert>{error}</Alert>}
            <Button className="h-11 w-full bg-primary hover:bg-primary-hover" disabled={pending || warehouses.length === 0} onClick={submit}>
              <ClipboardList className="size-4" /> {pending ? "Saving…" : initial ? "Save draft" : "Save as draft"}
            </Button>
            <p className="text-center text-xs text-slate-400">Then send it for approval from the order page. Cost in stock is price × rate, without recoverable GST.</p>
          </div>
        </Card>
      </div>
    </div>
  );
}

function StepTitle({ n, title }: { n: number; title: string }) {
  return (
    <h2 className="mb-3 flex items-center gap-2 font-semibold">
      <span className="grid size-6 place-items-center rounded-full bg-fuchsia-100 text-xs font-bold text-fuchsia-700">{n}</span>
      {title}
    </h2>
  );
}

function ProductSearch({ onAdd, kind }: { onAdd: (p: SupplyProduct) => void; kind: "import" | "packaging" }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SupplyProduct[]>([]);
  const [open, setOpen] = useState(false);
  const addRef = useRef(onAdd);
  useEffect(() => { addRef.current = onAdd; }, [onAdd]);

  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); return; }
    const t = setTimeout(async () => {
      setResults(await searchSupplyProducts(q, kind));
      setOpen(true);
    }, 200);
    return () => clearTimeout(t);
  }, [q, kind]);

  return (
    <div className="relative">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => results.length && setOpen(true)} placeholder="Add product: name or model number" className="pl-9" />
      </div>
      {open && results.length > 0 && (
        <ul className="absolute z-20 mt-1 max-h-96 w-full overflow-auto rounded-lg border border-slate-200 bg-surface py-1 shadow-lg">
          {results.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => { addRef.current(p); setQ(""); setOpen(false); }} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-slate-50">
                <span className="min-w-0">
                  <span className="font-medium">{p.name}</span>
                  <span className="block truncate text-xs text-slate-500">{p.sku} · cost {inr(p.purchase_cost)}</span>
                </span>
                <Badge tone={p.item_type ? "blue" : "green"}>{ITEM_TYPE[p.item_type ?? "finished"]}</Badge>
              </button>
            </li>
          ))}
          <li className="border-t border-slate-100 px-3 py-1.5 text-right">
            <button type="button" className="text-xs text-slate-500 hover:underline" onClick={() => setOpen(false)}>Close</button>
          </li>
        </ul>
      )}
    </div>
  );
}
