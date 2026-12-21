"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Ban, Pencil, Plus, RotateCcw, Search, Trash2, Trophy } from "lucide-react";
import { Alert, Button, Input, Label, Select, Textarea } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { todayIST } from "@/lib/gst";
import { CURRENCY_LABEL, ITEM_TYPE } from "@/lib/status";
import { awardRfq, cancelRfq, deleteRfqQuote, saveRfq, saveRfqQuote, searchSupplyProducts, type SupplyProduct } from "./actions";

const PRIMARY = "bg-primary hover:bg-primary-hover";
type Currency = "INR" | "CNY" | "USD";

function useDone() {
  const router = useRouter();
  const pathname = usePathname();
  return () => { router.replace(pathname); router.refresh(); };
}

// ---------------------------------------------------------------------------
// New / edit request
// ---------------------------------------------------------------------------
export function RfqForm({ initial }: { initial?: { id: string; product: { id: string; name: string; sku: string; item_type: string | null }; qty: number; neededBy: string | null; notes: string | null } }) {
  const router = useRouter();
  const [product, setProduct] = useState(initial?.product ?? null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SupplyProduct[]>([]);
  const [qty, setQty] = useState(initial ? String(initial.qty) : "");
  const [neededBy, setNeededBy] = useState(initial?.neededBy ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (q.trim().length < 2) { setResults([]); return; }
    timer.current = setTimeout(async () => setResults(await searchSupplyProducts(q, "import")), 250);
  }, [q]);
  function save() {
    setError(null);
    if (!product) return setError("Choose the product.");
    if (!(Number(qty) > 0)) return setError("Enter the quantity wanted.");
    start(async () => {
      const res = await saveRfq({ rfqId: initial?.id ?? null, productId: product.id, qty: Number(qty), neededBy: neededBy || null, notes });
      if (res.error) return setError(res.error);
      router.push(`/supply/quotations/${res.id}`);
    });
  }
  return (
    <div className="space-y-4">
      <div>
        <Label htmlFor="rfq-q">Product</Label>
        {product ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm">
            <div className="min-w-0"><div className="truncate font-medium">{product.name}</div><div className="font-mono text-xs text-slate-500">{product.sku} · {ITEM_TYPE[product.item_type ?? "finished"]}</div></div>
            <Button size="sm" variant="secondary" onClick={() => setProduct(null)}>Change</Button>
          </div>
        ) : (
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <Input id="rfq-q" className="pl-9" placeholder="Search a part, packaging piece or product…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
            {results.length > 0 && (
              <ul className="absolute z-10 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-slate-200 bg-white text-sm shadow-lg">
                {results.map((p) => (
                  <li key={p.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => { setProduct(p); setQ(""); setResults([]); }}>
                    <span className="font-medium">{p.name}</span> <span className="font-mono text-xs text-slate-500">{p.sku}</span></button></li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="rfq-qty">Quantity wanted</Label><Input id="rfq-qty" type="number" min="1" step="1" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} /></div>
        <div><Label htmlFor="rfq-need" hint="optional">Needed by</Label><Input id="rfq-need" type="date" min={todayIST()} value={neededBy} onChange={(e) => setNeededBy(e.target.value)} /></div>
      </div>
      <div><Label htmlFor="rfq-notes" hint="optional">What to quote for</Label><Textarea id="rfq-notes" rows={3} placeholder="e.g. CE and BIS marked, printed logo, packed 50 per carton" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      {error && <Alert>{error}</Alert>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => router.back()}>Cancel</Button>
        <Button className={PRIMARY} disabled={pending} onClick={save}>{pending ? "Saving…" : initial ? "Save" : "Create request"}</Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// A supplier's quote
// ---------------------------------------------------------------------------
export type RfqQuoteRow = {
  id: string; supplier_id: string; quote_date: string; currency: string; unit_price: number;
  moq: number | null; lead_days: number | null; valid_until: string | null; terms: string | null; notes: string | null;
};

export function RfqQuoteButton({ rfqId, suppliers, quote }: { rfqId: string; suppliers: { id: string; name: string; currency: string | null }[]; quote?: RfqQuoteRow }) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [supplierId, setSupplierId] = useState(quote?.supplier_id ?? "");
  const [quoteDate, setQuoteDate] = useState(quote?.quote_date ?? todayIST());
  const [currency, setCurrency] = useState<Currency>((quote?.currency as Currency) ?? "INR");
  const [price, setPrice] = useState(quote ? String(quote.unit_price) : "");
  const [moq, setMoq] = useState(quote?.moq != null ? String(quote.moq) : "");
  const [lead, setLead] = useState(quote?.lead_days != null ? String(quote.lead_days) : "");
  const [validUntil, setValidUntil] = useState(quote?.valid_until ?? "");
  const [terms, setTerms] = useState(quote?.terms ?? "");
  const [notes, setNotes] = useState(quote?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function openDialog() {
    if (!quote) {
      setSupplierId(""); setQuoteDate(todayIST()); setCurrency("INR"); setPrice(""); setMoq(""); setLead(""); setValidUntil(""); setTerms(""); setNotes("");
    }
    setError(null);
    setOpen(true);
  }
  function chooseSupplier(id: string) {
    setSupplierId(id);
    const c = suppliers.find((s) => s.id === id)?.currency;
    if (!quote && (c === "INR" || c === "CNY" || c === "USD")) setCurrency(c);
  }
  function save() {
    setError(null);
    if (!supplierId) return setError("Choose the supplier.");
    if (price === "" || !(Number(price) >= 0)) return setError("Enter the price per piece.");
    start(async () => {
      const res = await saveRfqQuote({
        quoteId: quote?.id ?? null, rfqId, supplierId, quoteDate, currency, unitPrice: Number(price),
        moq: moq ? Number(moq) : null, leadDays: lead ? Number(lead) : null, validUntil: validUntil || null, terms, notes,
      });
      if (res.error) return setError(res.error);
      setOpen(false);
      done();
    });
  }
  return (
    <>
      {quote
        ? <button type="button" aria-label="Edit quote" title="Edit" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" onClick={openDialog}><Pencil className="size-4" /></button>
        : <Button variant="secondary" onClick={openDialog}><Plus className="size-4" /> Add quote</Button>}
      {open && (
        <Dialog title={quote ? "Edit quote" : "Supplier quote"} onClose={() => setOpen(false)}>
          <div className="space-y-3">
            <div>
              <Label htmlFor="rq-sup">Supplier</Label>
              <Select id="rq-sup" value={supplierId} onChange={(e) => chooseSupplier(e.target.value)}>
                <option value="">Choose…</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><Label htmlFor="rq-date">Quote date</Label><Input id="rq-date" type="date" max={todayIST()} value={quoteDate} onChange={(e) => setQuoteDate(e.target.value)} /></div>
              <div>
                <Label htmlFor="rq-cur">Currency</Label>
                <Select id="rq-cur" value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
                  {(["INR", "CNY", "USD"] as const).map((c) => <option key={c} value={c}>{CURRENCY_LABEL[c]}</option>)}
                </Select>
              </div>
              <div><Label htmlFor="rq-price" hint="without GST">Price per piece</Label><Input id="rq-price" type="number" min="0" step="0.0001" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
              <div><Label htmlFor="rq-moq" hint="optional">Minimum order</Label><Input id="rq-moq" type="number" min="1" step="1" inputMode="numeric" value={moq} onChange={(e) => setMoq(e.target.value)} /></div>
              <div><Label htmlFor="rq-lead" hint="days, optional">Lead time</Label><Input id="rq-lead" type="number" min="0" max="365" step="1" inputMode="numeric" value={lead} onChange={(e) => setLead(e.target.value)} /></div>
              <div><Label htmlFor="rq-valid" hint="optional">Valid until</Label><Input id="rq-valid" type="date" min={quoteDate} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></div>
            </div>
            <div><Label htmlFor="rq-terms" hint="optional">Payment and delivery terms</Label><Input id="rq-terms" maxLength={300} placeholder="e.g. 30% advance, balance before shipping, FOB Shenzhen" value={terms} onChange={(e) => setTerms(e.target.value)} /></div>
            <div><Label htmlFor="rq-notes" hint="optional">Notes</Label><Textarea id="rq-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          </div>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button className={PRIMARY} disabled={pending} onClick={save}>{pending ? "Saving…" : "Save quote"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function RemoveRfqQuoteButton({ quoteId, supplierName }: { quoteId: string; supplierName: string }) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button type="button" aria-label={`Remove ${supplierName}'s quote`} title="Remove" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600" onClick={() => { setError(null); setOpen(true); }}><Trash2 className="size-4" /></button>
      {open && (
        <Dialog title="Remove quote" onClose={() => setOpen(false)}>
          <p className="text-sm text-slate-600">Remove {supplierName}&apos;s quote from this request?</p>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button variant="danger" disabled={pending} onClick={() => start(async () => {
              const res = await deleteRfqQuote(quoteId);
              if (res.error) setError(res.error); else { setOpen(false); done(); }
            })}>{pending ? "Removing…" : "Remove"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function AwardButton({ rfqId, quoteId, supplierName }: { rfqId: string; quoteId: string | null; supplierName?: string }) {
  const done = useDone();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <Button size="sm" variant={quoteId ? "primary" : "secondary"} className={quoteId ? PRIMARY : undefined} disabled={pending}
        aria-label={quoteId ? `Award to ${supplierName}` : "Reopen the request"}
        onClick={() => start(async () => {
          setError(null);
          const res = await awardRfq(rfqId, quoteId);
          if (res.error) setError(res.error); else done();
        })}>
        {quoteId ? <><Trophy className="size-4" /> Award</> : <><RotateCcw className="size-4" /> Reopen</>}
      </Button>
      {error && <div className="mt-2 text-left"><Alert>{error}</Alert></div>}
    </>
  );
}

export function CancelRfqButton({ rfqId }: { rfqId: string }) {
  const done = useDone();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <Button variant="secondary" onClick={() => { setError(null); setOpen(true); }}><Ban className="size-4" /> Cancel request</Button>
      {open && (
        <Dialog title="Cancel the request" onClose={() => setOpen(false)}>
          <Label htmlFor="rfq-cr">Reason</Label>
          <Textarea id="rfq-cr" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. bought from the usual supplier" />
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button variant="danger" disabled={pending} onClick={() => start(async () => {
              if (!reason.trim()) return setError("Enter why it is cancelled.");
              const res = await cancelRfq(rfqId, reason);
              if (res.error) setError(res.error); else { setOpen(false); done(); }
            })}>{pending ? "Cancelling…" : "Cancel request"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
