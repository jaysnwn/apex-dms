"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast as notify } from "sonner";
import { Alert, Button, Card, Input, Label, cn } from "@/components/ui";
import { LinkButton } from "@/components/chip";
import { calcLine } from "@/lib/gst";
import { inr, qty as fmtQty } from "@/lib/format";
import { AddProductRow, LinesTable } from "../../../bill-lines";
import type { BuilderLine } from "../../../billing-screen";
import { editInvoice, searchProducts, type InvoiceEditLine, type PickerProduct } from "../../../actions";

export type EditorLine = BuilderLine & {
  lineId?: string;
  returned: number;
  // the line as issued; an untouched line keeps these figures exactly
  original?: { qty: number; price: number; discount: number; gross: number; discountAmount: number; taxable: number; tax: number; total: number };
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function InvoiceEditor({
  invoiceId, brandId, brandName, oldTotal, paid, dispatched, warehouseName, initialLines, ownQty,
}: {
  invoiceId: string;
  brandId: string;
  brandName: string;
  oldTotal: number;
  paid: number;
  dispatched: boolean;
  warehouseName: string | null;
  initialLines: EditorLine[];
  ownQty: Record<string, number>;
}) {
  const router = useRouter();
  const [lines, setLines] = useState<EditorLine[]>(initialLines);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [stockShort, setStockShort] = useState(false);
  const [pending, start] = useTransition();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PickerProduct[]>([]);
  const [loading, setLoading] = useState(false);
  const [flashId, setFlashId] = useState<{ id: string; n: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const searchRef = useRef<HTMLInputElement>(null);

  // search this brand's products as you type
  useEffect(() => {
    clearTimeout(timer.current);
    const term = q.trim();
    if (!term) { setResults([]); return; }
    setLoading(true);
    timer.current = setTimeout(async () => {
      const found = await searchProducts(term, brandId);
      // stock this invoice already holds counts as available for it
      setResults(found.map((p) => ({ ...p, available: p.available + (ownQty[p.id] ?? 0) })));
      setLoading(false);
    }, 200);
  }, [q, brandId, ownQty]);

  // a "save anyway" offer is for the lines it was made for
  useEffect(() => setStockShort(false), [lines]);

  const price = (l: EditorLine) => l.price ?? l.product.retailer_price;
  const untouched = (l: EditorLine) => !!l.original && l.qty === l.original.qty && price(l) === l.original.price && l.discount === l.original.discount;
  const calc = lines.map((l) => {
    if (untouched(l) && l.original) return { gross: l.original.gross, discount: l.original.discountAmount, taxable: l.original.taxable, tax: l.original.tax, total: l.original.total };
    return calcLine(l.qty || 0, price(l), l.product.retailer_price_mode, l.discount || 0, l.product.gst_rate);
  });
  const taxable = r2(calc.reduce((t, c) => t + c.taxable, 0));
  const tax = r2(calc.reduce((t, c) => t + c.tax, 0));
  const newTotal = Math.round(taxable + tax);
  const roundOff = r2(newTotal - (taxable + tax));
  const diff = newTotal - oldTotal;
  const inCart = useMemo(() => new Map(lines.map((l) => [l.product.id, l.qty])), [lines]);
  const changed =
    lines.length !== initialLines.length ||
    lines.some((l, i) => !l.lineId || l.lineId !== initialLines[i]?.lineId || !untouched(l));
  const badQty = lines.some((l) => !(l.qty > 0));

  const setLine = (id: string, patch: Partial<BuilderLine>) => setLines((prev) => prev.map((l) => {
    if (l.product.id !== id) return l;
    if (l.returned > 0) {
      if ((patch.price !== undefined && (patch.price ?? l.product.retailer_price) !== price(l)) || (patch.discount !== undefined && patch.discount !== l.discount)) {
        notify.error(`${l.product.name} has a return, so its price and discount can't change.`);
        return l;
      }
      if (patch.qty !== undefined && patch.qty < l.returned) {
        notify.error(`${fmtQty(l.returned)} of ${l.product.name} already came back, so the quantity can't go below that.`);
        return { ...l, qty: l.returned };
      }
    }
    return { ...l, ...patch };
  }));
  const removeLine = (id: string) => {
    const l = lines.find((x) => x.product.id === id);
    if (l && l.returned > 0) { notify.error(`${l.product.name} has a return and can't be removed.`); return; }
    setLines((prev) => prev.filter((x) => x.product.id !== id));
  };
  const add = (p: PickerProduct) => {
    setLines((prev) => {
      const i = prev.findIndex((l) => l.product.id === p.id);
      if (i >= 0) return prev.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l));
      return [...prev, { product: p, qty: 1, discount: 0, price: null, returned: 0 }];
    });
    setFlashId({ id: p.id, n: Date.now() });
  };

  function save(override = false) {
    setError(null);
    const payload: InvoiceEditLine[] = lines.map((l) =>
      l.lineId
        ? { invoice_line_id: l.lineId, qty: l.qty, unit_price: price(l), discount_pct: l.discount || 0 }
        : { product_id: l.product.id, qty: l.qty, unit_price: l.price, discount_pct: l.discount || 0 });
    start(async () => {
      const r = await editInvoice(invoiceId, payload, reason, override);
      if (r.error) {
        setError(r.error);
        setStockShort(r.hint === "STOCK_SHORT" && !dispatched);
        return;
      }
      router.push(`/sales/invoices/${invoiceId}?edited=1`);
    });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="min-w-0 space-y-4">
        <Alert tone="blue">
          {dispatched
            ? <>These goods have already left{warehouseName ? ` ${warehouseName}` : ""}. Adding items takes them out of that warehouse now; reducing items puts them back into its stock.</>
            : <>Not dispatched yet: the warehouse will pick the edited items.</>}
          {paid > 0 && <> The shop has paid {inr(paid)} on this bill; if the new total is lower, the extra goes to their other unpaid bills and then becomes shop credit.</>}
        </Alert>
        <Card className="overflow-hidden">
          {lines.length > 0 ? (
            <LinesTable
              lines={lines} calc={calc} available={(_, fb) => fb} isManager maxDisc={100}
              effDisc={(l) => l.discount || 0} flashId={flashId} onLine={setLine} onRemove={removeLine}
            />
          ) : (
            <div className="px-6 pt-8 pb-4 text-center">
              <p className="text-[15px] font-medium text-text">No products left</p>
              <p className="mt-1 text-sm text-text-2">An invoice needs at least one product. To drop the whole bill, cancel it or record a return instead.</p>
            </div>
          )}
          <AddProductRow
            ref={searchRef} q={q} setQ={setQ} results={results} loading={loading} inCart={inCart} brandName={brandName}
            onAdd={add}
            onEnterExact={() => { const t = q.trim().toLowerCase(); const hit = results.find((p) => p.sku.toLowerCase() === t || p.barcode === q.trim()); if (hit) { add(hit); setQ(""); return true; } return false; }}
            onScan={(code) => setQ(code)}
          />
        </Card>
        {lines.some((l) => l.returned > 0) && (
          <p className="text-xs text-slate-500">
            Lines with a return keep their price and discount, and their quantity can&apos;t go below what came back:{" "}
            {lines.filter((l) => l.returned > 0).map((l) => `${l.product.name} (${fmtQty(l.returned)} returned)`).join(", ")}.
          </p>
        )}
      </div>

      <div className="space-y-4">
        <Card className="p-5">
          <dl className="tabular space-y-1.5 text-sm">
            <Row k="Taxable value" v={inr(taxable)} />
            <Row k="GST" v={inr(tax)} />
            {roundOff !== 0 && <Row k="Round off" v={inr(roundOff)} />}
            <Row k="New total" v={inr(newTotal)} strong />
            <Row k="Was" v={inr(oldTotal)} />
            <div className={cn("flex justify-between font-medium", diff > 0 ? "text-amber-800" : diff < 0 ? "text-emerald-700" : "text-slate-500")}>
              <dt>Difference</dt><dd>{diff > 0 ? "+ " : diff < 0 ? "− " : ""}{inr(Math.abs(diff))}</dd>
            </div>
          </dl>
          <div className="mt-4">
            <Label htmlFor="edit-reason">Reason</Label>
            <Input id="edit-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. shop took 2 more on delivery" />
          </div>
          <p className="mt-2 text-xs text-slate-500">The invoice keeps its number and date. Totals and GST are worked out again, and the change is logged with your name and reason.</p>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <LinkButton href={`/sales/invoices/${invoiceId}`}>Cancel</LinkButton>
            {stockShort ? (
              <Button variant="danger" disabled={pending} onClick={() => save(true)}>{pending ? "Saving…" : "Save anyway"}</Button>
            ) : (
              <Button disabled={pending || !changed || badQty || lines.length === 0 || !reason.trim()} onClick={() => save(false)}>{pending ? "Saving…" : "Save changes"}</Button>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between", strong && "border-t border-slate-100 pt-1.5 font-semibold")}>
      <dt className={strong ? "" : "text-slate-500"}>{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}
