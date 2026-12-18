"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Alert, Button, Card, Input, Label, Textarea, cn } from "@/components/ui";
import { BarcodeScanButton } from "@/components/barcode-scanner";
import { date, inr, qty as fmtQty } from "@/lib/format";
import { searchWords } from "@/lib/search-words";
import type { Terms } from "@/lib/business-shared";
import { allocateReturn, estimateCredit, isFree, replaceNow, unitPrice, type ReturnableLine, type ReturnCondition, type ReturnGive } from "@/lib/returns";
import { RetailerSelect } from "../../retailer-select";
import type { PickerRetailer } from "../../actions";
import { ConditionPicker, NO_CONDITION, conditionMissing, type ConditionValue } from "../../condition-picker";
import { recordReturn, returnableItems, type ReturnLineInput } from "../actions";

type Row = { key: string; productId: string; qty: string; picks: Record<string, string> | null; state: ConditionValue; give: ReturnGive };
type Product = { id: string; name: string; sku: string; barcode: string | null; left: number };

const num = (v: string) => Number(v) || 0;
// Only a faulty item is replaced: choosing Good puts it back to a credit note.
const isBad = (r: Row) => r.state.condition === "damaged" || r.state.condition === "defective";
const isSwap = (r: Row) => r.give === "replacement" && isBad(r);
const units = (take?: Map<string, number>) => [...(take?.values() ?? [])].reduce((s, n) => s + n, 0);

export function ReturnForm({ initialRetailer, terms }: { initialRetailer: PickerRetailer | null; terms: Terms }) {
  const router = useRouter();
  const [retailer, setRetailer] = useState<PickerRetailer | null>(initialRetailer);
  const [lines, setLines] = useState<ReturnableLine[] | null>(null);
  const [stock, setStock] = useState<Record<string, number>>({});
  const [rows, setRows] = useState<Row[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const returnId = useRef(crypto.randomUUID());

  useEffect(() => {
    setLines(null);
    setRows([]);
    setError(null);
    if (!retailer) return;
    let live = true;
    returnableItems(retailer.id).then((res) => {
      if (!live) return;
      setLines(res.lines ?? []);
      setStock(res.stock ?? {});
      if (res.error) setError(res.error);
    });
    return () => { live = false; };
  }, [retailer]);

  const products = useMemo(() => {
    const m = new Map<string, Product>();
    for (const l of lines ?? []) {
      const p = m.get(l.product_id) ?? { id: l.product_id, name: l.product_name, sku: l.sku, barcode: l.barcode, left: 0 };
      if (!l.written_off) p.left += l.qty - l.returned;
      m.set(l.product_id, p);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  }, [lines]);

  const alloc = useMemo(
    () => allocateReturn(rows.map((r) => ({
      key: r.key, productId: r.productId, qty: num(r.qty),
      picks: r.picks && Object.fromEntries(Object.entries(r.picks).map(([k, v]) => [k, num(v)])),
    })), lines ?? []),
    [rows, lines],
  );
  const credit = useMemo(() => estimateCredit(rows.filter((r) => !isSwap(r)).map((r) => alloc.get(r.key)?.take ?? new Map()), lines ?? []), [rows, alloc, lines]);
  // Per product: two entries of the same product share what is in stock.
  const swaps = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) if (isSwap(r)) m.set(r.productId, (m.get(r.productId) ?? 0) + units(alloc.get(r.key)?.take));
    return [...m].filter(([, n]) => n > 0).map(([id, n]) => ({ id, name: products.find((p) => p.id === id)?.name ?? "Item", n, ...replaceNow(n, stock[id] ?? 0) }));
  }, [rows, alloc, products, stock]);
  const credits = credit.invoices.length > 0;
  const saveLabel = swaps.length > 0
    ? credits ? `Save: replacement${credit.total > 0 ? ` and ${inr(credit.total)} credit` : " and return"}` : swaps.every((s) => s.now === 0) ? "Save, replacement pending" : "Give replacement"
    : credits && credit.total === 0 ? "Save return, no credit" : `Give credit note${credit.total > 0 ? ` of ${inr(credit.total)}` : ""}`;

  const patch = (key: string, p: Partial<Row>) => setRows((s) => s.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const add = (productId: string) => setRows((s) => [...s, { key: crypto.randomUUID(), productId, qty: "1", picks: null, state: NO_CONDITION, give: "credit" }]);

  function submit() {
    setError(null);
    if (!retailer) return setError(`Choose a ${terms.oneLower}.`);
    if (rows.length === 0) return setError("Add the product that came back.");
    const payload: ReturnLineInput[] = [];
    for (const r of rows) {
      const name = products.find((p) => p.id === r.productId)?.name ?? "Item";
      const a = alloc.get(r.key);
      if (!a || (a.take.size === 0 && a.short === 0)) return setError(`${name}: enter how many came back.`);
      if (a.short > 0) return setError(`${name}: ${fmtQty(a.short)} more than this ${terms.oneLower}'s invoices have left to return.`);
      const missing = conditionMissing(r.state);
      if (missing) return setError(`${name}: ${missing}.`);
      for (const [invoice_line_id, n] of a.take) payload.push({ invoice_line_id, qty: n, condition: r.state.condition as ReturnCondition, problem: r.state.problem.trim(), give: isSwap(r) ? "replacement" : "credit" });
    }
    start(async () => {
      const res = await recordReturn({ retailerId: retailer.id, lines: payload, note, returnId: returnId.current });
      if (res.ids?.length) router.push(`/sales/returns/${res.ids[0]}?new=1`);
      else setError(res.error ?? "Could not save the return. Try again.");
    });
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
      <div className="min-w-0 space-y-6">
        <Card className="p-5">
          <h2 className="mb-3 font-semibold">{terms.one}</h2>
          <RetailerSelect value={retailer} onChange={setRetailer} terms={terms} />
        </Card>

        {retailer && (
          <Card className="p-5">
            <h2 className="mb-3 font-semibold">What came back</h2>
            {lines === null ? (
              <p className="text-sm text-slate-500">Loading what this {terms.oneLower} bought…</p>
            ) : products.length === 0 ? (
              <p className="text-sm text-slate-500">Nothing to return: this {terms.oneLower} has no dispatched invoice with items left on it.</p>
            ) : (
              <ProductSearch products={products} onPick={add} />
            )}
          </Card>
        )}

        {rows.map((r) => (
          <ReturnRowCard key={r.key} row={r} product={products.find((p) => p.id === r.productId)!}
            lines={(lines ?? []).filter((l) => l.product_id === r.productId)} take={alloc.get(r.key)?.take ?? new Map()} short={alloc.get(r.key)?.short ?? 0} available={stock[r.productId] ?? 0}
            onChange={(p) => patch(r.key, p)} onRemove={() => setRows((s) => s.filter((x) => x.key !== r.key))} />
        ))}
      </div>

      <div className="space-y-6">
        <Card className="p-5">
          <h2 className="mb-3 font-semibold">What the shop gets</h2>
          {swaps.length > 0 && (
            <ul className={cn("space-y-2 text-sm", credits && "mb-3 border-b border-slate-100 pb-3")}>
              {swaps.map((s) => (
                <li key={s.id}>
                  <div className="flex justify-between gap-3"><span className="text-slate-500">New {s.name}</span><span className="tabular font-semibold">{fmtQty(s.n)}</span></div>
                  {s.wait > 0 && <p className="text-xs text-red-700">{s.now > 0 ? `${fmtQty(s.now)} from stock now, ${fmtQty(s.wait)}` : "Out of stock:"} pending until stock comes.</p>}
                </li>
              ))}
            </ul>
          )}
          {!credits && swaps.length > 0 ? (
            <p className="mt-2 text-sm text-text-2">No money changes. The invoice stays as it is.</p>
          ) : !credits ? (
            <p className="text-sm text-slate-500">Add a product to see it here.</p>
          ) : (
            <>
              <dl className="tabular space-y-1.5 text-sm">
                {credit.invoices.map((i) => (
                  <div key={i.invoiceNo} className="flex justify-between gap-3">
                    <dt className="text-slate-500">Against <span className="font-mono text-xs">{i.invoiceNo}</span></dt><dd>{inr(i.amount)}</dd>
                  </div>
                ))}
                <div className="flex justify-between border-t border-slate-100 pt-1.5 font-semibold"><dt>Total credit, about</dt><dd>{inr(credit.total)}</dd></div>
              </dl>
              {credit.total === 0 && <p className="mt-3 text-sm text-text-2">This was given free, so there is no money to give back. The goods still come back.</p>}
              {credit.invoices.length > 1 && <p className="mt-3 text-xs text-slate-500">A credit note belongs to one invoice, so this return makes {credit.invoices.length} credit notes.</p>}
            </>
          )}
          {(credits || swaps.length === 0) && <p className="mt-3 text-xs text-slate-500">The amount comes off that invoice. If it is already paid, the money goes to the {terms.oneLower}&apos;s other unpaid bills, and the rest stays as shop credit for the next bill.</p>}
          <div className="mt-4">
            <Label htmlFor="rnote" hint="optional">Note</Label>
            <Textarea id="rnote" rows={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Printed on the paper, e.g. brought back by Sachin" />
          </div>
        </Card>
        {error && <Alert>{error}</Alert>}
        <Button className="h-12 w-full text-base" disabled={pending} onClick={submit}>
          {pending ? "Saving…" : saveLabel}
        </Button>
      </div>
    </div>
  );
}

// Only what this shop bought and can still return. Adding a product twice is allowed:
// one good and one damaged are two entries.
function ProductSearch({ products, onPick }: { products: Product[]; onPick: (id: string) => void }) {
  const [q, setQ] = useState("");
  const words = searchWords(q);
  const found = products.filter((p) => {
    const hay = `${p.name} ${p.sku} ${p.barcode ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  return (
    <>
      <div className="flex gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Product that came back" placeholder="Type product name, model or barcode…" autoComplete="off"
          onKeyDown={(e) => { if (e.key === "Enter" && q.trim() && found[0]) { e.preventDefault(); onPick(found[0].id); setQ(""); } }} />
        <BarcodeScanButton onDetected={setQ} />
      </div>
      <ul className="mt-3 max-h-72 divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200">
        {found.length === 0 && <li className="px-3 py-3 text-sm text-slate-500">This shop has no invoice with that product left to return.</li>}
        {found.map((p) => (
          <li key={p.id}>
            <button type="button" disabled={p.left <= 0} onClick={() => { onPick(p.id); setQ(""); }}
              className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-sunken disabled:opacity-60">
              <span className="min-w-0"><span className="font-medium">{p.name}</span><span className="block font-mono text-xs text-slate-500">{p.sku}</span></span>
              <span className="shrink-0 text-xs text-slate-500">{p.left > 0 ? `${fmtQty(p.left)} can come back` : "Invoice written off"}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

const GIVE: { key: ReturnGive; label: string }[] = [{ key: "credit", label: "Credit note" }, { key: "replacement", label: "Replacement" }];

function ReturnRowCard({ row, product, lines, take, short, available, onChange, onRemove }: {
  row: Row; product: Product; lines: ReturnableLine[]; take: Map<string, number>; short: number; available: number;
  onChange: (p: Partial<Row>) => void; onRemove: () => void;
}) {
  const manual = row.picks !== null;
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => { card.current?.scrollIntoView({ block: "center" }); }, []); // a new item starts below the product list
  const total = units(take);
  return (
    <div ref={card}>
    <Card className="p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0"><h3 className="font-semibold">{product.name}</h3><div className="font-mono text-xs text-slate-500">{product.sku}</div></div>
        <Button type="button" variant="ghost" size="sm" onClick={onRemove} aria-label={`Remove ${product.name}`}><Trash2 className="size-4" /></Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-[120px_1fr]">
        <div>
          <Label htmlFor={`q-${row.key}`}>Coming back</Label>
          <Input id={`q-${row.key}`} type="number" inputMode="decimal" min={0} step="any" className="tabular text-lg font-semibold"
            value={manual ? String(total) : row.qty} disabled={manual} onChange={(e) => onChange({ qty: e.target.value })} />
        </div>
        <div>
          <div className="mb-1.5 text-[13px] font-medium text-text">Condition</div>
          <ConditionPicker name={product.name} value={row.state} onChange={(state) => onChange({ state })} />
          {isBad(row) && (
            <div className="mt-4">
              <div className="mb-1.5 text-[13px] font-medium text-text">Give the shop</div>
              <div role="group" aria-label={`What the shop gets for ${product.name}`} className="grid grid-cols-2 gap-2">
                {GIVE.map((g) => (
                  <button key={g.key} type="button" aria-pressed={row.give === g.key} onClick={() => onChange({ give: g.key })}
                    className={cn("rounded-lg border px-2 py-2 text-sm font-medium",
                      row.give === g.key ? "border-primary bg-primary-soft text-primary-text" : "border-slate-300 bg-surface hover:border-slate-400")}>
                    {g.label}
                  </button>
                ))}
              </div>
              {row.give === "replacement" && (
                <p className={cn("mt-1.5 text-xs", available >= total ? "text-slate-500" : "text-red-700")}>
                  Same product, new. {available > 0 ? `${fmtQty(available)} in stock.` : "Out of stock now: it stays pending until you give it."}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="mt-5 mb-2 flex items-center justify-between gap-3">
        <div className="text-[13px] font-medium text-text">From invoice</div>
        <div className="flex rounded-lg border p-0.5 text-xs">
          <button type="button" aria-pressed={!manual} onClick={() => onChange({ picks: null, qty: manual && total > 0 ? String(total) : row.qty })} className={cn("rounded-md px-2 py-1", !manual && "bg-primary text-on-fill")}>Oldest first</button>
          <button type="button" aria-pressed={manual} onClick={() => manual || onChange({ picks: Object.fromEntries([...take].map(([k, n]) => [k, String(n)])) })} className={cn("rounded-md px-2 py-1", manual && "bg-primary text-on-fill")}>Choose</button>
        </div>
      </div>
      <ul className="max-h-72 divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200">
        {lines.map((l) => {
          const n = take.get(l.invoice_line_id) ?? 0;
          const left = l.qty - l.returned;
          return (
            <li key={l.invoice_line_id} className={cn("flex items-center justify-between gap-3 px-3 py-2 text-sm", n > 0 && "bg-primary-soft")}>
              <div className="min-w-0">
                <span className="font-mono text-xs font-medium">{l.invoice_no}</span> <span className="text-xs text-slate-500">· {date(l.invoice_date)}</span>
                <div className="text-xs text-slate-500">
                  {l.written_off ? "Part of this invoice is written off. Undo the write-off first." : `${fmtQty(left)} of ${fmtQty(l.qty)} left · ${isFree(l) ? "given free" : `billed at ${inr(unitPrice(l))} each`}`}
                </div>
              </div>
              {manual ? (
                <Input type="number" inputMode="decimal" min={0} max={left} step="any" placeholder="0" disabled={l.written_off} aria-label={`Units from ${l.invoice_no}`}
                  value={row.picks?.[l.invoice_line_id] ?? ""} onChange={(e) => onChange({ picks: { ...row.picks, [l.invoice_line_id]: e.target.value } })} className="tabular h-9 w-20 text-right" />
              ) : n > 0 ? <span className="tabular shrink-0 font-semibold text-primary-text">{fmtQty(n)} from here</span> : null}
            </li>
          );
        })}
      </ul>
      {short > 0 && <p className="mt-2 text-sm text-red-700">{fmtQty(short)} more than the invoices have left to return.</p>}
    </Card>
    </div>
  );
}
