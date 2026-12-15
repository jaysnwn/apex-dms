"use client";

import { ActionForm } from "@/components/action-form";
import { Input, Label, Textarea } from "@/components/ui";
import { GST_STATES } from "@/lib/states";
import { saveSupplier } from "./actions";

export type SupplierRow = {
  id?: string; name?: string; gstin?: string | null; state_code?: string | null; contact_name?: string | null; mobile?: string | null;
  email?: string | null; address?: string | null; city?: string | null; pincode?: string | null; credit_days?: number;
  bank_details?: string | null; notes?: string | null; is_active?: boolean; brand_id?: string | null; lead_days?: number;
  supplier_kind?: string | null; country?: string | null; currency?: string | null; local_name?: string | null; wechat?: string | null;
  website?: string | null; moq?: string | null; categories?: string | null; rating?: number | null;
};

const KINDS: Record<string, string> = { china: "China product supplier", packaging: "Packaging (India)", freight: "Freight forwarder", customs: "Customs broker / CHA", transport: "Transporter", other: "Other" };

export function SupplierForm({ supplier, brands = [], supplyChain = false }: { supplier?: SupplierRow; brands?: { id: string; name: string }[]; supplyChain?: boolean }) {
  const s = supplier ?? {};
  return (
    <ActionForm action={saveSupplier} submitLabel={s.id ? "Save changes" : "Create supplier"}>
      {s.id && <input type="hidden" name="id" value={s.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Label htmlFor="name">Supplier name</Label><Input id="name" name="name" defaultValue={s.name ?? ""} required /></div>
        <div><Label htmlFor="gstin" hint="sets the state">GSTIN</Label><Input id="gstin" name="gstin" defaultValue={s.gstin ?? ""} maxLength={15} className="font-mono uppercase" /></div>
        <div>
          <Label htmlFor="state" hint="if no GSTIN">State</Label>
          <select id="state" name="state_code" defaultValue={s.state_code ?? ""} className="h-10 w-full rounded-lg border border-slate-300 bg-surface px-3 text-sm">
            <option value="">—</option>
            {Object.entries(GST_STATES).map(([k, v]) => <option key={k} value={k}>{k} {v}</option>)}
          </select>
        </div>
        <div><Label htmlFor="contact">Contact person</Label><Input id="contact" name="contact_name" defaultValue={s.contact_name ?? ""} /></div>
        <div><Label htmlFor="mobile">Mobile</Label><Input id="mobile" name="mobile" defaultValue={s.mobile ?? ""} inputMode="tel" maxLength={14} /></div>
        <div><Label htmlFor="email">Email</Label><Input id="email" name="email" type="email" defaultValue={s.email ?? ""} /></div>
        <div><Label htmlFor="credit">Credit period (days)</Label><Input id="credit" name="credit_days" type="number" min={0} max={365} defaultValue={s.credit_days ?? 30} /></div>
        <div>
          <Label htmlFor="brand" hint="used for the reorder list">Supplies brand</Label>
          <select id="brand" name="brand_id" defaultValue={s.brand_id ?? ""} className="h-10 w-full rounded-lg border border-slate-300 bg-surface px-3 text-sm">
            <option value="">Any / several</option>
            {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
        <div><Label htmlFor="lead" hint="days from order to arrival">Delivery time</Label><Input id="lead" name="lead_days" type="number" min={0} max={180} defaultValue={s.lead_days ?? 8} /></div>
        <div className="sm:col-span-2"><Label htmlFor="address">Address</Label><Input id="address" name="address" defaultValue={s.address ?? ""} /></div>
        <div><Label htmlFor="city">City</Label><Input id="city" name="city" defaultValue={s.city ?? ""} /></div>
        <div><Label htmlFor="pin">PIN code</Label><Input id="pin" name="pincode" defaultValue={s.pincode ?? ""} maxLength={6} /></div>
        {supplyChain && (
          <>
            <input type="hidden" name="supply_fields" value="1" />
            <div className="border-t border-slate-100 pt-4 sm:col-span-2"><h3 className="font-semibold">Supply chain</h3><p className="text-xs text-slate-500">For China factories, packaging printers, forwarders and agents.</p></div>
            <div>
              <Label htmlFor="kind">Supplier type</Label>
              <select id="kind" name="supplier_kind" defaultValue={s.supplier_kind ?? ""} className="h-10 w-full rounded-lg border border-slate-300 bg-surface px-3 text-sm">
                <option value="">—</option>
                {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div><Label htmlFor="country">Country</Label><Input id="country" name="country" defaultValue={s.country ?? ""} placeholder="China" /></div>
            <div>
              <Label htmlFor="currency" hint="for purchase orders">Currency</Label>
              <select id="currency" name="currency" defaultValue={s.currency ?? ""} className="h-10 w-full rounded-lg border border-slate-300 bg-surface px-3 text-sm">
                <option value="">—</option>
                <option value="CNY">RMB (¥)</option>
                <option value="USD">USD ($)</option>
                <option value="INR">INR (₹)</option>
              </select>
            </div>
            <div><Label htmlFor="local" hint="optional">Chinese name</Label><Input id="local" name="local_name" defaultValue={s.local_name ?? ""} /></div>
            <div><Label htmlFor="wechat" hint="optional">WeChat / WhatsApp</Label><Input id="wechat" name="wechat" defaultValue={s.wechat ?? ""} /></div>
            <div><Label htmlFor="web" hint="optional">Website</Label><Input id="web" name="website" defaultValue={s.website ?? ""} /></div>
            <div><Label htmlFor="moq" hint="optional">Minimum order</Label><Input id="moq" name="moq" defaultValue={s.moq ?? ""} placeholder="e.g. 1,000 pcs per model" /></div>
            <div>
              <Label htmlFor="rating" hint="optional">Rating</Label>
              <select id="rating" name="rating" defaultValue={s.rating ? String(s.rating) : ""} className="h-10 w-full rounded-lg border border-slate-300 bg-surface px-3 text-sm">
                <option value="">—</option>
                {[5, 4, 3, 2, 1].map((r) => <option key={r} value={r}>{r} of 5</option>)}
              </select>
            </div>
            <div className="sm:col-span-2"><Label htmlFor="cats" hint="optional">Products they make</Label><Input id="cats" name="categories" defaultValue={s.categories ?? ""} placeholder="GaN chargers, power banks, cables" /></div>
          </>
        )}
        <div className="sm:col-span-2"><Label htmlFor="bank" hint="for payments">Bank details</Label><Textarea id="bank" name="bank_details" rows={2} defaultValue={s.bank_details ?? ""} /></div>
        <div className="sm:col-span-2"><Label htmlFor="notes">Notes</Label><Textarea id="notes" name="notes" rows={2} defaultValue={s.notes ?? ""} /></div>
        {s.id && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="is_active" defaultChecked={s.is_active ?? true} className="size-4" /> Active (shown when creating purchases)
          </label>
        )}
      </div>
    </ActionForm>
  );
}
