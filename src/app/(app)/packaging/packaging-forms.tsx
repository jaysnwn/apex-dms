"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Boxes, PackagePlus } from "lucide-react";
import { Alert, Button, Card, Input, Label, Select, Textarea, cn } from "@/components/ui";
import { PACKAGING_KIND } from "@/lib/status";
import { savePackagingItem, savePackagingProject, type PackagingSpecs } from "@/app/(app)/supply/actions";

const PRIMARY = "bg-primary text-on-fill hover:bg-primary-hover";

// ---------------------------------------------------------------------------
// Project: one per finished product
// ---------------------------------------------------------------------------
export function PackagingProjectForm({ products, initial }: {
  products: { id: string; name: string; sku: string }[];
  initial?: { projectId: string; productId: string; name: string; brief: string; targetDate: string | null; notes: string; locked: boolean };
}) {
  const router = useRouter();
  const [productId, setProductId] = useState(initial?.productId ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [brief, setBrief] = useState(initial?.brief ?? "");
  const [targetDate, setTargetDate] = useState(initial?.targetDate ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function chooseProduct(id: string) {
    setProductId(id);
    const p = products.find((x) => x.id === id);
    if (p && (!name || products.some((x) => `${x.name} packaging` === name))) setName(`${p.name} packaging`);
  }
  function save() {
    setError(null);
    if (!productId) return setError("Choose the product.");
    if (!name.trim()) return setError("Enter a name.");
    start(async () => {
      const res = await savePackagingProject({ projectId: initial?.projectId ?? null, productId, name, brief, targetDate: targetDate || null, notes });
      if (res.error) return setError(res.error);
      router.push(`/packaging/${res.id ?? initial?.projectId}`);
      router.refresh();
    });
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
      <Card className="space-y-4 p-5">
        <div>
          <Label htmlFor="pp-prod" hint="the finished product this packaging is for">Product</Label>
          <Select id="pp-prod" value={productId} disabled={initial?.locked} onChange={(e) => chooseProduct(e.target.value)}>
            <option value="">Choose…</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}
          </Select>
          {initial?.locked && <p className="mt-1 text-xs text-slate-500">The product cannot change once pieces are added.</p>}
        </div>
        <div><Label htmlFor="pp-name">Project name</Label><Input id="pp-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div>
          <Label htmlFor="pp-brief" hint="optional">Brief</Label>
          <Textarea id="pp-brief" rows={5} maxLength={4000} value={brief} onChange={(e) => setBrief(e.target.value)}
            placeholder="Look and feel, brand colours, must-have text (MRP, address, warnings), launch, budget per unit…" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label htmlFor="pp-date" hint="optional">Needed by</Label><Input id="pp-date" type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} /></div>
        </div>
        <div><Label htmlFor="pp-notes" hint="optional">Notes</Label><Textarea id="pp-notes" rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        {error && <Alert>{error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => router.back()}>Cancel</Button>
          <Button className={PRIMARY} disabled={pending} onClick={save}><Boxes className="size-4" /> {pending ? "Saving…" : initial ? "Save project" : "Start project"}</Button>
        </div>
      </Card>
      <Card className="h-fit p-5 text-sm text-slate-600">
        <h3 className="mb-2 font-semibold text-slate-900">How it works</h3>
        <ol className="list-decimal space-y-1.5 pl-4">
          <li>Add the pieces: box, insert, manual, sticker, master carton…</li>
          <li>For each piece, upload design versions and send them for approval.</li>
          <li>Collect printer quotes and check proofs or samples.</li>
          <li>Order the approved design: the purchase order carries it.</li>
        </ol>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Piece: kind, specs and the packaging product a purchase order buys
// ---------------------------------------------------------------------------
const EMPTY_SPECS: PackagingSpecs = { length_mm: "", width_mm: "", height_mm: "", material: "", gsm: "", printing: "", finish: "", print_text: "", spec_notes: "" };

export function PackagingItemForm({ projectId, productSku, packagingProducts, initial }: {
  projectId: string;
  productSku: string;
  packagingProducts: { id: string; name: string; sku: string }[];
  initial?: { itemId: string; kind: string; name: string; qtyPerUnit: number; productId: string; specs: PackagingSpecs; onOrders: boolean };
}) {
  const router = useRouter();
  const [kind, setKind] = useState(initial?.kind ?? "box");
  const [name, setName] = useState(initial?.name ?? "");
  const [qtyPerUnit, setQtyPerUnit] = useState(initial ? String(initial.qtyPerUnit) : "1");
  const [mode, setMode] = useState<"new" | "existing">(initial ? "existing" : "new");
  const [productId, setProductId] = useState(initial?.productId ?? "");
  const [specs, setSpecs] = useState<PackagingSpecs>(initial?.specs ?? EMPTY_SPECS);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (k: keyof PackagingSpecs) => (e: { target: { value: string } }) => setSpecs((s) => ({ ...s, [k]: e.target.value }));

  function chooseKind(k: string) {
    if (!name || Object.values(PACKAGING_KIND).includes(name)) setName(PACKAGING_KIND[k]);
    setKind(k);
  }
  function save() {
    setError(null);
    if (!name.trim()) return setError("Enter a name.");
    if (!(Number(qtyPerUnit) > 0)) return setError("Enter how many one product uses.");
    if (mode === "existing" && !productId) return setError("Choose the packaging product.");
    start(async () => {
      const res = await savePackagingItem({
        itemId: initial?.itemId ?? null, projectId, kind, name, qtyPerUnit: Number(qtyPerUnit),
        productId: mode === "existing" ? productId : null, specs,
      });
      if (res.error) return setError(res.error);
      router.push(`/packaging/items/${res.id ?? initial?.itemId}`);
      router.refresh();
    });
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
      <Card className="space-y-4 p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="pi-kind">Piece</Label>
            <Select id="pi-kind" value={kind} onChange={(e) => chooseKind(e.target.value)}>
              {Object.entries(PACKAGING_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </div>
          <div><Label htmlFor="pi-name">Name</Label><Input id="pi-name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Retail box" /></div>
          <div>
            <Label htmlFor="pi-qty" hint="a carton of 20 products: 0.05">Used per product</Label>
            <Input id="pi-qty" type="number" min="0.0001" step="0.0001" inputMode="decimal" value={qtyPerUnit} onChange={(e) => setQtyPerUnit(e.target.value)} />
          </div>
        </div>

        {!initial && (
          <div>
            <Label>Packaging product</Label>
            <div className="flex h-10 rounded-lg border border-slate-300 p-0.5 text-sm">
              <button type="button" onClick={() => setMode("new")} className={cn("flex-1 rounded-md px-2", mode === "new" ? "bg-primary text-on-fill" : "text-slate-600")}>Make a new one</button>
              <button type="button" onClick={() => setMode("existing")} disabled={packagingProducts.length === 0}
                className={cn("flex-1 rounded-md px-2 disabled:opacity-40", mode === "existing" ? "bg-primary text-on-fill" : "text-slate-600")}>Use an existing one</button>
            </div>
            {mode === "new" && <p className="mt-1 text-xs text-slate-500">A product of type packaging is made for it (model number {productSku}-…, GST 18%). Purchase orders buy that product; correct its HSN and GST on the product page if needed.</p>}
          </div>
        )}
        {(mode === "existing" || initial) && (
          <div>
            <Label htmlFor="pi-prod">Packaging product</Label>
            <Select id="pi-prod" value={productId} disabled={initial?.onOrders} onChange={(e) => setProductId(e.target.value)}>
              <option value="">Choose…</option>
              {packagingProducts.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}
            </Select>
            {initial?.onOrders && <p className="mt-1 text-xs text-slate-500">This piece is on purchase orders, so its product stays.</p>}
          </div>
        )}

        <div className="border-t border-slate-100 pt-4">
          <h3 className="mb-3 font-semibold">Specs</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><Label htmlFor="ps-l" hint="mm">Length</Label><Input id="ps-l" type="number" min="0" step="0.1" inputMode="decimal" value={specs.length_mm} onChange={set("length_mm")} /></div>
            <div><Label htmlFor="ps-w" hint="mm">Width</Label><Input id="ps-w" type="number" min="0" step="0.1" inputMode="decimal" value={specs.width_mm} onChange={set("width_mm")} /></div>
            <div><Label htmlFor="ps-h" hint="mm">Height</Label><Input id="ps-h" type="number" min="0" step="0.1" inputMode="decimal" value={specs.height_mm} onChange={set("height_mm")} /></div>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor="ps-mat">Material</Label><Input id="ps-mat" maxLength={120} value={specs.material} onChange={set("material")} placeholder="e.g. Duplex board, Kraft, Art paper" /></div>
            <div><Label htmlFor="ps-gsm">GSM</Label><Input id="ps-gsm" type="number" min="20" max="2000" step="1" inputMode="numeric" value={specs.gsm} onChange={set("gsm")} /></div>
            <div><Label htmlFor="ps-print">Printing</Label><Input id="ps-print" maxLength={120} value={specs.printing} onChange={set("printing")} placeholder="e.g. 4+0 CMYK, 1 Pantone" /></div>
            <div><Label htmlFor="ps-fin">Finish</Label><Input id="ps-fin" maxLength={200} value={specs.finish} onChange={set("finish")} placeholder="e.g. Matte lamination, spot UV, foil" /></div>
          </div>
          <div className="mt-3">
            <Label htmlFor="ps-text" hint="MRP block, address, barcode, warnings">Text that must be printed</Label>
            <Textarea id="ps-text" rows={3} maxLength={2000} value={specs.print_text} onChange={set("print_text")} />
          </div>
          <div className="mt-3"><Label htmlFor="ps-notes" hint="optional">Other specs</Label><Textarea id="ps-notes" rows={2} maxLength={2000} value={specs.spec_notes} onChange={set("spec_notes")} /></div>
        </div>
        {error && <Alert>{error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => router.back()}>Cancel</Button>
          <Button className={PRIMARY} disabled={pending} onClick={save}><PackagePlus className="size-4" /> {pending ? "Saving…" : initial ? "Save piece" : "Add piece"}</Button>
        </div>
      </Card>
      <Card className="h-fit p-5 text-sm text-slate-600">
        <h3 className="mb-2 font-semibold text-slate-900">Specs travel with the design</h3>
        <p>The printer quotes and prints from these specs and the approved design. Changing specs after approval is recorded in the history: start a new design version if the print changes.</p>
      </Card>
    </div>
  );
}
