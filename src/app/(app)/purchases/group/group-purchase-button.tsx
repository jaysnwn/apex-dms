"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ClipboardList } from "lucide-react";
import { Alert, Button, Label, Select } from "@/components/ui";
import { Dialog } from "@/components/dialog";
import { inr } from "@/lib/format";
import { purchaseFromGroupInvoice } from "../actions";

export function GroupPurchaseButton({ invoiceId, invoiceNo, sellerName, total, suppliers, supplierId, warehouses, blocked }: {
  invoiceId: string; invoiceNo: string; sellerName: string; total: number;
  suppliers: { id: string; name: string; gstin: string | null }[]; supplierId: string | null;
  warehouses: { id: string; name: string }[]; blocked: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [sup, setSup] = useState(supplierId ?? "");
  const [wh, setWh] = useState(warehouses[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <Button size="sm" className="bg-primary hover:bg-primary-hover" disabled={blocked} onClick={() => { setError(null); setOpen(true); }}>
        <ClipboardList className="size-4" /> Make purchase
      </Button>
      {open && (
        <Dialog title={`Purchase from ${invoiceNo}`} onClose={() => setOpen(false)}>
          <p className="mb-4 text-sm text-slate-600">
            A purchase order for {inr(total)} with the invoice&apos;s products, prices and GST. {invoiceNo} is entered as the supplier&apos;s bill. Receive it when the goods arrive.
          </p>
          <div className="grid gap-3">
            <div>
              <Label htmlFor="gp-sup">Supplier</Label>
              <Select id="gp-sup" value={sup} onChange={(e) => setSup(e.target.value)}>
                <option value="">Choose…</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.gstin ? ` · ${s.gstin}` : ""}</option>)}
              </Select>
              {!supplierId && <p className="mt-1 text-xs text-slate-500">No supplier has {sellerName}&apos;s GSTIN yet. Add it to the supplier so it is picked next time.</p>}
            </div>
            <div>
              <Label htmlFor="gp-wh">Goods arrive at</Label>
              <Select id="gp-wh" value={wh} onChange={(e) => setWh(e.target.value)}>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </div>
          </div>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Close</Button>
            <Button className="bg-primary hover:bg-primary-hover" disabled={pending} onClick={() => start(async () => {
              setError(null);
              const res = await purchaseFromGroupInvoice(invoiceId, sup, wh);
              if (res.error) return setError(res.error);
              setOpen(false);
              router.push(`/purchases/${res.id}`);
            })}>{pending ? "Saving…" : "Make purchase order"}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
