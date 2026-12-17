"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Ban, BadgeIndianRupee, Receipt, PackageCheck, Save, Search, Trash2, Truck } from "lucide-react";
import { Alert, Button, Card, Input, Label, Select, Textarea } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { todayIST } from "@/lib/gst";
import { inr, qty as fmtQty } from "@/lib/format";
import { CURRENCY_LABEL, CURRENCY_SIGN, ITEM_TYPE } from "@/lib/status";
import {
  addCostExpenseCategories, applyCostingPrice, cancelPacking, cancelTransfer, receiveTransfer, recordPacking, saveBom, saveProductCosting, searchSupplyProducts,
  sendTransfer, setTransferFreight, type SupplyProduct,
} from "./actions";

const PRIMARY = "bg-primary hover:bg-primary-hover";

function useDone() {
  const router = useRouter();
  const pathname = usePathname();
  return () => { router.replace(pathname); router.refresh(); };
}
const num = (s: string) => (s.trim() === "" ? null : Number(s));

// ---------------------------------------------------------------------------
// Planning sheet
// ---------------------------------------------------------------------------
type Currency = "INR" | "CNY" | "USD";
export function PlanForm({ productId, plan, lastRate, hint }: {
  productId: string;
  plan: { currency: string; unitPrice: number | null; rate: number | null; importPerUnit: number | null; labourPerUnit: number | null; freightPerUnit: number | null; marginPct: number | null; notes: string | null } | null;
  lastRate: Record<string, number>;
  hint: { price: number; currency: string; poNo: string } | null;
}) {
  const done = useDone();
  const s = (v: number | null | undefined) => (v == null ? "" : String(v));
  const [currency, setCurrency] = useState<Currency>((plan?.currency as Currency) ?? (hint?.currency as Currency) ?? "CNY");
  const [unitPrice, setUnitPrice] = useState(s(plan?.unitPrice ?? hint?.price));
  const [rate, setRate] = useState(s(plan?.rate ?? lastRate[plan?.currency ?? hint?.currency ?? "CNY"]));
  const [imp, setImp] = useState(s(plan?.importPerUnit));
  const [labour, setLabour] = useState(s(plan?.labourPerUnit));
  const [freight, setFreight] = useState(s(plan?.freightPerUnit));
  const [margin, setMargin] = useState(s(plan?.marginPct));
  const [notes, setNotes] = useState(plan?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const fx = currency !== "INR";
  function chooseCurrency(c: Currency) { setCurrency(c); if (c !== "INR" && lastRate[c]) setRate(String(lastRate[c])); }
  function save() {
    setError(null); setSaved(false);
    if (fx && unitPrice && !(Number(rate) > 0)) return setError(`Enter the ${CURRENCY_LABEL[currency]} rate in rupees.`);
    start(async () => {
      const res = await saveProductCosting({
        productId, currency, unitPrice: num(unitPrice), rate: fx ? num(rate) : null, importPerUnit: num(imp),
        labourPerUnit: num(labour), freightPerUnit: num(freight), marginPct: num(margin), notes,
      });
      if (res.error) return setError(res.error);
      setSaved(true);
      done();
    });
  }
  return (
    <Card className="p-5">
      <h3 className="font-semibold">Planning sheet</h3>
      <p className="mb-3 text-sm text-slate-500">Per unit, without GST. Packaging is worked out from the pieces&apos; chosen quotes.</p>
      <div className="space-y-3">
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <div>
            <Label htmlFor="pl-price" hint={hint ? `last PO ${hint.poNo}: ${CURRENCY_SIGN[hint.currency] ?? ""}${hint.price}` : undefined}>Factory price</Label>
            <Input id="pl-price" type="number" min="0" step="0.0001" inputMode="decimal" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="pl-cur">In</Label>
            <Select id="pl-cur" value={currency} onChange={(e) => chooseCurrency(e.target.value as Currency)}>
              {(["CNY", "USD", "INR"] as const).map((c) => <option key={c} value={c}>{CURRENCY_LABEL[c]}</option>)}
            </Select>
          </div>
        </div>
        {fx && <div><Label htmlFor="pl-rate" hint={`₹ per ${CURRENCY_LABEL[currency]}`}>Exchange rate</Label><Input id="pl-rate" type="number" min="0" step="0.0001" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></div>}
        <div><Label htmlFor="pl-imp" hint="₹ per unit">Shipping, duty &amp; clearing</Label><Input id="pl-imp" type="number" min="0" step="0.01" inputMode="decimal" value={imp} onChange={(e) => setImp(e.target.value)} /></div>
        <div><Label htmlFor="pl-lab" hint="₹ per unit packed">Packing labour</Label><Input id="pl-lab" type="number" min="0" step="0.01" inputMode="decimal" value={labour} onChange={(e) => setLabour(e.target.value)} /></div>
        <div><Label htmlFor="pl-fr" hint="₹ per unit">Freight to selling warehouse</Label><Input id="pl-fr" type="number" min="0" step="0.01" inputMode="decimal" value={freight} onChange={(e) => setFreight(e.target.value)} /></div>
        <div><Label htmlFor="pl-margin" hint="on cost">Our margin %</Label><Input id="pl-margin" type="number" min="0" max="500" step="0.1" inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} /></div>
        <div><Label htmlFor="pl-notes" hint="optional">Notes</Label><Textarea id="pl-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      </div>
      {error && <div className="mt-3"><Alert>{error}</Alert></div>}
      {saved && !error && <div className="mt-3"><Alert tone="green">Planning sheet saved.</Alert></div>}
      <div className="mt-4 flex justify-end"><Button className={PRIMARY} disabled={pending} onClick={save}><Save className="size-4" /> {pending ? "Saving…" : "Save plan"}</Button></div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Bill of materials: the parts (packaging pieces are kept on the project)
// ---------------------------------------------------------------------------
type BomRow = { product: { id: string; name: string; sku: string; item_type: string | null }; qty: string };
export function BomEditor({ productId, initial }: { productId: string; initial: BomRow[] }) {
  const done = useDone();
  const [rows, setRows] = useState<BomRow[]>(initial);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SupplyProduct[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (q.trim().length < 2) { setResults([]); return; }
    timer.current = setTimeout(async () => setResults((await searchSupplyProducts(q)).filter((p) => p.item_type && p.item_type !== "packaging")), 250);
  }, [q]);
  const dirty = JSON.stringify(rows.map((r) => [r.product.id, r.qty])) !== JSON.stringify(initial.map((r) => [r.product.id, r.qty]));
  function save() {
    setError(null); setSaved(false);
    if (rows.some((r) => !(Number(r.qty) > 0))) return setError("Every part needs how many one product uses.");
    start(async () => {
      const res = await saveBom(productId, rows.map((r) => ({ componentId: r.product.id, qtyPerUnit: Number(r.qty) })));
      if (res.error) return setError(res.error);
      setSaved(true);
      done();
    });
  }
  return (
    <div>
      {rows.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
          {rows.map((r, i) => (
            <li key={r.product.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0"><div className="truncate font-medium">{r.product.name}</div><div className="font-mono text-xs text-slate-500">{r.product.sku} · {ITEM_TYPE[r.product.item_type ?? "finished"]}</div></div>
              <div className="flex shrink-0 items-center gap-2">
                <Input aria-label={`${r.product.name} per product`} className="w-20 text-right" type="number" min="0.0001" step="0.0001" inputMode="decimal" value={r.qty}
                  onChange={(e) => setRows((p) => p.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
                <span className="text-xs text-slate-500">per product</span>
                <button type="button" aria-label={`Remove ${r.product.name}`} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600" onClick={() => setRows((p) => p.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="relative mt-3">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
        <Input aria-label="Add a part" className="pl-9" placeholder="Add a part: bare unit, cable, adapter…" value={q} onChange={(e) => setQ(e.target.value)} />
        {results.length > 0 && (
          <ul className="absolute z-10 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-slate-200 bg-white text-sm shadow-lg">
            {results.map((p) => (
              <li key={p.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => { setRows((r) => (r.some((x) => x.product.id === p.id) ? r : [...r, { product: p, qty: "1" }])); setQ(""); setResults([]); }}>
                <span className="font-medium">{p.name}</span> <span className="font-mono text-xs text-slate-500">{p.sku}</span></button></li>
            ))}
          </ul>
        )}
      </div>
      {error && <div className="mt-3"><Alert>{error}</Alert></div>}
      {saved && !error && !dirty && <div className="mt-3"><Alert tone="green">Parts saved.</Alert></div>}
      {dirty && <div className="mt-3 flex justify-end"><Button className={PRIMARY} disabled={pending} onClick={save}><Save className="size-4" /> {pending ? "Saving…" : "Save parts"}</Button></div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Distributor price from cost + margin
// ---------------------------------------------------------------------------
export function ApplyPriceButton({ productId, cost, marginPct, price, label }: { productId: string; cost: number; marginPct: number; price: number; label: string }) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => { setError(null); setOpen(true); }}><BadgeIndianRupee className="size-4" /> {label}</Button>
      {open && (
        <Dialog title="Set the distributor price" onClose={() => setOpen(false)}>
          <p className="text-sm text-slate-600">Cost {inr(cost)} + {marginPct}% margin = <b>{inr(price)}</b> without GST. Invoices and quotations to distributors use it from now on.</p>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button className={PRIMARY} disabled={pending} onClick={() => start(async () => {
              const res = await applyCostingPrice(productId, cost, marginPct);
              if (res.error) setError(res.error); else { setOpen(false); done(); }
            })}>{pending ? "Saving…" : "Set price"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

// Packing labour and freight are paid through Expenses, under two categories
// that profit leaves out (they are already in product cost).
export function CostExpenseCategoriesButton() {
  const done = useDone();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <Button size="sm" variant="secondary" disabled={pending} onClick={() => start(async () => {
        setError(null);
        const res = await addCostExpenseCategories();
        if (res.error) setError(res.error); else done();
      })}><Receipt className="size-4" /> {pending ? "Adding…" : "Add the two expense categories"}</Button>
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
    </>
  );
}

// ---------------------------------------------------------------------------
// Packing
// ---------------------------------------------------------------------------
export type PackProduct = { id: string; name: string; sku: string; labour: number | null; bom: { componentId: string; name: string; role: string; perUnit: number }[] };
export function PackingForm({ products, warehouses, stock, initialProductId }: {
  products: PackProduct[];
  warehouses: { id: string; name: string }[];
  stock: Record<string, number>; // `${warehouseId}:${productId}` → on hand
  initialProductId: string | null;
}) {
  const router = useRouter();
  const [productId, setProductId] = useState(initialProductId ?? products[0]?.id ?? "");
  const product = products.find((p) => p.id === productId) ?? null;
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? "");
  const [packedOn, setPackedOn] = useState(todayIST());
  const [qty, setQty] = useState("");
  const [labour, setLabour] = useState(product?.labour != null ? String(product.labour) : "");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const n = Number(qty) || 0;
  const needs = useMemo(() => (product?.bom ?? []).map((b) => {
    const need = Math.round(n * b.perUnit * 1000) / 1000;
    const have = stock[`${warehouseId}:${b.componentId}`] ?? 0;
    return { ...b, need, have, short: need > have };
  }), [product, n, warehouseId, stock]);
  function chooseProduct(id: string) {
    setProductId(id);
    const p = products.find((x) => x.id === id);
    setLabour(p?.labour != null ? String(p.labour) : "");
  }
  function save() {
    setError(null);
    if (!productId) return setError("Choose the product.");
    if (!(n > 0)) return setError("Enter how many were packed.");
    start(async () => {
      const res = await recordPacking({ productId, warehouseId, packedOn, qty: n, labourPerUnit: num(labour), notes });
      if (res.error) return setError(res.error);
      router.push(`/supply/packing/${res.id}`);
      router.refresh();
    });
  }
  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
      <Card className="space-y-4 p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="pk-prod">Product packed</Label>
            <Select id="pk-prod" value={productId} onChange={(e) => chooseProduct(e.target.value)}>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}
            </Select>
          </div>
          <div>
            <Label htmlFor="pk-wh">Packed at</Label>
            <Select id="pk-wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </div>
          <div><Label htmlFor="pk-on">Packed on</Label><Input id="pk-on" type="date" max={todayIST()} value={packedOn} onChange={(e) => setPackedOn(e.target.value)} /></div>
          <div><Label htmlFor="pk-qty">Units packed</Label><Input id="pk-qty" type="number" min="1" step="1" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} /></div>
          <div><Label htmlFor="pk-lab" hint="₹ per unit">Labour</Label><Input id="pk-lab" type="number" min="0" step="0.01" inputMode="decimal" value={labour} onChange={(e) => setLabour(e.target.value)} placeholder="0" /></div>
        </div>
        {product && (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <tr><th className="px-3 py-2">Used</th><th className="px-3 py-2 text-right">Per product</th><th className="px-3 py-2 text-right">Needed</th><th className="px-3 py-2 text-right">In this warehouse</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {needs.map((b) => (
                  <tr key={b.componentId} className={b.short && n > 0 ? "bg-red-50" : undefined}>
                    <td className="px-3 py-2">{b.name}<div className="text-xs text-slate-500">{b.role === "packaging" ? "Packaging" : "Part"}</div></td>
                    <td className="tabular px-3 py-2 text-right">{fmtQty(b.perUnit)}</td>
                    <td className="tabular px-3 py-2 text-right">{n > 0 ? fmtQty(b.need) : "—"}</td>
                    <td className={b.short && n > 0 ? "tabular px-3 py-2 text-right font-semibold text-red-700" : "tabular px-3 py-2 text-right"}>{fmtQty(b.have)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div><Label htmlFor="pk-notes" hint="optional">Notes</Label><Textarea id="pk-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        {error && <Alert>{error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => router.back()}>Cancel</Button>
          <Button className={PRIMARY} disabled={pending || !product || needs.some((b) => b.short && n > 0)} onClick={save}><PackageCheck className="size-4" /> {pending ? "Saving…" : "Record packing"}</Button>
        </div>
      </Card>
      <Card className="h-fit p-5 text-sm text-slate-600">
        <h3 className="mb-2 font-semibold text-slate-900">What this does</h3>
        <p>Takes the parts and packaging out of the packing warehouse, oldest batch first, at what each actually cost, adds the labour, and makes a batch of packed products with its real cost per unit. Send it to the selling warehouse with a transfer.</p>
      </Card>
    </div>
  );
}

export function CancelPackingButton({ jobId }: { jobId: string }) {
  return <ReasonButton label="Cancel" title="Cancel packing" intro="The parts and packaging go back to stock and the packed units are removed. Only possible while every packed unit is still in the packing warehouse."
    confirm="Cancel packing" run={(r) => cancelPacking(jobId, r)} />;
}

function ReasonButton({ label, title, intro, confirm, run }: { label: string; title: string; intro: string; confirm: string; run: (reason: string) => Promise<{ error?: string }> }) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <Button variant="secondary" onClick={() => { setError(null); setOpen(true); }}><Ban className="size-4" /> {label}</Button>
      {open && (
        <Dialog title={title} onClose={() => setOpen(false)}>
          <p className="mb-3 text-sm text-slate-600">{intro}</p>
          <Label htmlFor="rb-r">Reason</Label>
          <Textarea id="rb-r" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Keep</Button>
            <Button variant="danger" disabled={pending || !reason.trim()} onClick={() => start(async () => {
              const res = await run(reason);
              if (res.error) setError(res.error); else { setOpen(false); done(); }
            })}>{pending ? "Saving…" : confirm}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Transfers
// ---------------------------------------------------------------------------
export type TransferBatch = { batchId: string; batchNo: string; warehouseId: string; productName: string; sku: string; qty: number; unitCost: number };
export function TransferForm({ warehouses, batches, defaults }: {
  warehouses: { id: string; name: string; purpose: string | null }[];
  batches: TransferBatch[];
  defaults: { fromId: string; toId: string };
}) {
  const router = useRouter();
  const [fromId, setFromId] = useState(defaults.fromId);
  const [toId, setToId] = useState(defaults.toId);
  const [sentOn, setSentOn] = useState(todayIST());
  const [transporter, setTransporter] = useState("");
  const [vehicle, setVehicle] = useState("");
  const [lrNo, setLrNo] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Record<string, { qty: string; cartons: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const here = batches.filter((b) => b.warehouseId === fromId);
  const chosen = here.filter((b) => Number(lines[b.batchId]?.qty) > 0);
  const totalCartons = chosen.reduce((t, b) => t + (Number(lines[b.batchId]?.cartons) || 0), 0);
  const set = (id: string, k: "qty" | "cartons", v: string) => setLines((p) => ({ ...p, [id]: { qty: p[id]?.qty ?? "", cartons: p[id]?.cartons ?? "", [k]: v } }));
  function save() {
    setError(null);
    if (!toId || fromId === toId) return setError("Choose where it goes.");
    if (chosen.length === 0) return setError("Enter the quantity of at least one batch.");
    const over = chosen.find((b) => Number(lines[b.batchId].qty) > b.qty);
    if (over) return setError(`${over.batchNo}: only ${fmtQty(over.qty)} there.`);
    if (chosen.some((b) => !(Number(lines[b.batchId]?.cartons) > 0))) return setError("Enter the cartons of every line: freight is shared by cartons.");
    start(async () => {
      const res = await sendTransfer({
        fromId, toId, sentOn, transporter, vehicle, lrNo, notes,
        lines: chosen.map((b) => ({ batchId: b.batchId, qty: Number(lines[b.batchId].qty), cartons: Number(lines[b.batchId].cartons) })),
      });
      if (res.error) return setError(res.error);
      router.push(`/supply/transfers/${res.id}`);
      router.refresh();
    });
  }
  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
      <Card className="space-y-4 p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="tr-from">From</Label>
            <Select id="tr-from" value={fromId} onChange={(e) => { setFromId(e.target.value); setLines({}); }}>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </div>
          <div>
            <Label htmlFor="tr-to">To</Label>
            <Select id="tr-to" value={toId} onChange={(e) => setToId(e.target.value)}>
              <option value="">Choose…</option>
              {warehouses.filter((w) => w.id !== fromId).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </div>
        </div>
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
              <tr><th className="px-3 py-2">Batch</th><th className="px-3 py-2 text-right">There</th><th className="px-3 py-2 text-right">Send</th><th className="px-3 py-2 text-right">Cartons</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {here.length === 0 && <tr><td colSpan={4} className="px-3 py-8 text-center text-slate-500">No batches in this warehouse.</td></tr>}
              {here.map((b) => (
                <tr key={b.batchId}>
                  <td className="px-3 py-2"><div className="font-medium">{b.productName}</div><div className="text-xs text-slate-500"><span className="font-mono">{b.batchNo}</span> · {inr(b.unitCost)} a unit</div></td>
                  <td className="tabular px-3 py-2 text-right">{fmtQty(b.qty)}</td>
                  <td className="px-3 py-2 text-right"><Input aria-label={`Send of ${b.batchNo}`} className="ml-auto w-24 text-right" type="number" min="0" max={b.qty} step="1" inputMode="numeric" value={lines[b.batchId]?.qty ?? ""} onChange={(e) => set(b.batchId, "qty", e.target.value)} /></td>
                  <td className="px-3 py-2 text-right"><Input aria-label={`Cartons of ${b.batchNo}`} className="ml-auto w-20 text-right" type="number" min="0" step="1" inputMode="numeric" value={lines[b.batchId]?.cartons ?? ""} onChange={(e) => set(b.batchId, "cartons", e.target.value)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label htmlFor="tr-on">Sent on</Label><Input id="tr-on" type="date" max={todayIST()} value={sentOn} onChange={(e) => setSentOn(e.target.value)} /></div>
          <div><Label htmlFor="tr-tp" hint="optional">Transporter</Label><Input id="tr-tp" maxLength={120} value={transporter} onChange={(e) => setTransporter(e.target.value)} /></div>
          <div><Label htmlFor="tr-veh" hint="optional">Vehicle number</Label><Input id="tr-veh" maxLength={40} value={vehicle} onChange={(e) => setVehicle(e.target.value)} /></div>
          <div><Label htmlFor="tr-lr" hint="optional">LR / docket number</Label><Input id="tr-lr" maxLength={60} value={lrNo} onChange={(e) => setLrNo(e.target.value)} /></div>
        </div>
        <div><Label htmlFor="tr-notes" hint="optional">Notes</Label><Textarea id="tr-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        {error && <Alert>{error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => router.back()}>Cancel</Button>
          <Button className={PRIMARY} disabled={pending} onClick={save}><Truck className="size-4" /> {pending ? "Saving…" : "Send"}</Button>
        </div>
      </Card>
      <Card className="h-fit p-5 text-sm text-slate-600">
        <h3 className="mb-2 font-semibold text-slate-900">{chosen.length} batch{chosen.length === 1 ? "" : "es"} · {fmtQty(totalCartons)} cartons</h3>
        <p>The goods leave this warehouse now and are on the way until received. Enter the freight bill on the transfer: it is shared by cartons and added to each unit&apos;s cost.</p>
      </Card>
    </div>
  );
}

export function ReceiveTransferButton({ transferId, sentOn, lines }: { transferId: string; sentOn: string; lines: { id: string; name: string; batchNo: string; qty: number }[] }) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(todayIST());
  const [got, setGot] = useState<Record<string, { received: string; damaged: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function openDialog() {
    setGot(Object.fromEntries(lines.map((l) => [l.id, { received: String(l.qty), damaged: "0" }])));
    setError(null);
    setOpen(true);
  }
  return (
    <>
      <Button className={PRIMARY} onClick={openDialog}><PackageCheck className="size-4" /> Receive</Button>
      {open && (
        <Dialog title="Receive transfer" onClose={() => setOpen(false)} wide>
          <div className="space-y-3">
            <div><Label htmlFor="rt-on">Received on</Label><Input id="rt-on" type="date" min={sentOn} max={todayIST()} value={on} onChange={(e) => setOn(e.target.value)} /></div>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Line</th><th className="py-1 text-right">Sent</th><th className="py-1 text-right">Arrived good</th><th className="py-1 text-right">Damaged</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2">{l.name}<div className="font-mono text-xs text-slate-500">{l.batchNo}</div></td>
                    <td className="tabular py-2 text-right">{fmtQty(l.qty)}</td>
                    <td className="py-2 text-right"><Input aria-label={`Arrived good of ${l.batchNo}`} className="ml-auto w-24 text-right" type="number" min="0" max={l.qty} step="1" inputMode="numeric" value={got[l.id]?.received ?? ""} onChange={(e) => setGot((p) => ({ ...p, [l.id]: { ...p[l.id], received: e.target.value } }))} /></td>
                    <td className="py-2 text-right"><Input aria-label={`Damaged of ${l.batchNo}`} className="ml-auto w-20 text-right" type="number" min="0" step="1" inputMode="numeric" value={got[l.id]?.damaged ?? ""} onChange={(e) => setGot((p) => ({ ...p, [l.id]: { ...p[l.id], damaged: e.target.value } }))} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-slate-500">Damaged units go to the receiving site&apos;s Rejected warehouse. Whatever is neither arrived nor damaged is counted as short.</p>
          </div>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button className={PRIMARY} disabled={pending} onClick={() => start(async () => {
              const res = await receiveTransfer(transferId, on, lines.map((l) => ({ lineId: l.id, received: Number(got[l.id]?.received) || 0, damaged: Number(got[l.id]?.damaged) || 0 })));
              if (res.error) setError(res.error); else { setOpen(false); done(); }
            })}>{pending ? "Saving…" : "Receive"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function FreightButton({ transferId, amount, vendorId, billNo, vendors }: { transferId: string; amount: number; vendorId: string | null; billNo: string | null; vendors: { id: string; name: string }[] }) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [amt, setAmt] = useState(amount ? String(amount) : "");
  const [vendor, setVendor] = useState(vendorId ?? "");
  const [bill, setBill] = useState(billNo ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <Button variant={amount ? "secondary" : undefined} className={amount ? undefined : PRIMARY} onClick={() => { setError(null); setOpen(true); }}><Truck className="size-4" /> {amount ? "Change freight" : "Enter freight"}</Button>
      {open && (
        <Dialog title="Freight of this trip" onClose={() => setOpen(false)}>
          <div className="space-y-3">
            <div><Label htmlFor="fr-amt" hint="₹, without GST">Freight</Label><Input id="fr-amt" type="number" min="0" step="0.01" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} /></div>
            <div>
              <Label htmlFor="fr-v" hint="optional">Transporter</Label>
              <Select id="fr-v" value={vendor} onChange={(e) => setVendor(e.target.value)}>
                <option value="">—</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </Select>
            </div>
            <div><Label htmlFor="fr-b" hint="optional">Bill number</Label><Input id="fr-b" maxLength={60} value={bill} onChange={(e) => setBill(e.target.value)} /></div>
            <p className="text-xs text-slate-500">Shared by cartons and added to each received unit&apos;s cost; the products&apos; cost follows.</p>
          </div>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button className={PRIMARY} disabled={pending || amt === ""} onClick={() => start(async () => {
              const res = await setTransferFreight(transferId, Number(amt), vendor || null, bill);
              if (res.error) setError(res.error); else { setOpen(false); done(); }
            })}>{pending ? "Saving…" : "Save freight"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function CancelTransferButton({ transferId }: { transferId: string }) {
  return <ReasonButton label="Cancel" title="Cancel transfer" intro="The goods go back to the warehouse they were sent from." confirm="Cancel transfer" run={(r) => cancelTransfer(transferId, r)} />;
}

