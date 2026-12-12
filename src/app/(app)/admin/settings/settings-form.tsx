"use client";

import { useActionState } from "react";
import { saveSettings, type SettingsState } from "./actions";
import { Alert, Button, Input, Label, Select, Textarea } from "@/components/ui";
import { ALL_PAYMENT_METHODS, paymentMethodsFrom } from "@/lib/business-shared";
import { PAYMENT_METHOD } from "@/lib/status";

export type CompanySettings = {
  legal_name: string;
  gstin: string | null;
  state_code: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  bank_details: string | null;
  invoice_terms: string | null;
  doc_prefix: string;
  salesman_max_discount: number;
  salesman_can_invoice: boolean | null;
  billing_max_discount: number;
  reorder_lead_days: number;
  reorder_cover_days: number;
  expense_claim_days: number;
  geofence_radius_m: number;
  gps_min_accuracy_m: number;
  live_location_minutes: number;
  payment_methods: string[] | null;
  customer_term: string | null;
};

export function SettingsForm({ settings }: { settings: CompanySettings }) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveSettings, {});
  const methods = paymentMethodsFrom(settings.payment_methods);

  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Label htmlFor="legal_name">Legal name</Label>
        <Input id="legal_name" name="legal_name" defaultValue={settings.legal_name} required />
      </div>
      <div>
        <Label htmlFor="gstin">GSTIN</Label>
        <Input id="gstin" name="gstin" defaultValue={settings.gstin ?? ""} maxLength={15} className="uppercase" />
      </div>
      <div>
        <Label htmlFor="state_code" hint="27 = Maharashtra">GST state code</Label>
        <Input id="state_code" name="state_code" defaultValue={settings.state_code ?? "27"} maxLength={2} required />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="address">Address</Label>
        <Textarea id="address" name="address" rows={2} defaultValue={settings.address ?? ""} />
      </div>
      <div>
        <Label htmlFor="phone">Phone</Label>
        <Input id="phone" name="phone" defaultValue={settings.phone ?? ""} />
      </div>
      <div>
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" defaultValue={settings.email ?? ""} />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="bank_details" hint="printed on invoices">Bank details</Label>
        <Textarea id="bank_details" name="bank_details" rows={3} defaultValue={settings.bank_details ?? ""} />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="invoice_terms" hint="printed on invoices">Terms and conditions</Label>
        <Textarea id="invoice_terms" name="invoice_terms" rows={3} defaultValue={settings.invoice_terms ?? ""} />
      </div>
      <div>
        <Label htmlFor="doc_prefix" hint="orders, receipts, purchases">Document prefix</Label>
        <Input id="doc_prefix" name="doc_prefix" defaultValue={settings.doc_prefix} maxLength={6} required className="uppercase" />
      </div>
      <div>
        <Label htmlFor="customer_term" hint="menu, lists and forms">Your customers are</Label>
        <Select id="customer_term" name="customer_term" defaultValue={settings.customer_term === "distributor" ? "distributor" : "retailer"}>
          <option value="retailer">Retailers</option>
          <option value="distributor">Distributors</option>
        </Select>
      </div>
      <div className="border-t border-slate-100 pt-4 sm:col-span-2"><h3 className="font-semibold">Billing and stock rules</h3><p className="text-xs text-slate-500">Super Admin and Managers can give any discount and change prices; these limits apply to the other roles.</p></div>
      <div>
        <Label htmlFor="billing_max_discount" hint="%">Max discount — billing staff</Label>
        <Input id="billing_max_discount" name="billing_max_discount" type="number" min={0} max={100} step="0.5" defaultValue={settings.billing_max_discount} required />
      </div>
      <div>
        <Label htmlFor="salesman_max_discount" hint="%">Max discount — salesmen</Label>
        <Input id="salesman_max_discount" name="salesman_max_discount" type="number" min={0} max={100} step="0.5" defaultValue={settings.salesman_max_discount} required />
      </div>
      <fieldset className="rounded-xl bg-sunken p-3 text-sm sm:col-span-2">
        <legend className="sr-only">Customers pay by</legend>
        <b aria-hidden="true">Customers pay by</b><span className="block text-xs text-text-2">Only these show when you record a payment. Choose at least one.</span>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
          {ALL_PAYMENT_METHODS.map((m) => (
            <label key={m} className="flex items-center gap-2">
              <input type="checkbox" name="payment_methods" value={m} defaultChecked={methods.includes(m)} className="size-5" />
              {PAYMENT_METHOD[m]}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex items-start gap-3 rounded-xl bg-sunken p-3 text-sm sm:col-span-2">
        <input type="hidden" name="salesman_can_invoice" value="off" />
        <input type="checkbox" name="salesman_can_invoice" value="on" defaultChecked={settings.salesman_can_invoice !== false} className="mt-0.5 size-5" />
        <span><b>Salesmen can make invoices from their own quotations</b><span className="block text-xs text-text-2">Same checks as the office (stock, credit limit, shop on hold) and never an override; anything stopped stays a quotation for the office.</span></span>
      </label>
      <div>
        <Label htmlFor="reorder_lead_days" hint="days from order to arrival">Supplier delivery time</Label>
        <Input id="reorder_lead_days" name="reorder_lead_days" type="number" min={0} max={180} defaultValue={settings.reorder_lead_days} required />
      </div>
      <div>
        <Label htmlFor="reorder_cover_days" hint="days of sales to order for">Reorder cover</Label>
        <Input id="reorder_cover_days" name="reorder_cover_days" type="number" min={1} max={365} defaultValue={settings.reorder_cover_days} required />
      </div>
      <div>
        <Label htmlFor="expense_claim_days" hint="older ones must be entered by the office">Salesman expense claim window (days)</Label>
        <Input id="expense_claim_days" name="expense_claim_days" type="number" min={1} max={365} defaultValue={settings.expense_claim_days} required />
      </div>
      <div>
        <Label htmlFor="geofence_radius_m" hint="check-in within this distance = GPS verified">Shop check-in radius (m)</Label>
        <Input id="geofence_radius_m" name="geofence_radius_m" type="number" min={20} max={5000} defaultValue={settings.geofence_radius_m} required />
      </div>
      <div>
        <Label htmlFor="gps_min_accuracy_m" hint="weaker GPS is shown as “Weak GPS”">Minimum GPS accuracy (m)</Label>
        <Input id="gps_min_accuracy_m" name="gps_min_accuracy_m" type="number" min={5} max={2000} defaultValue={settings.gps_min_accuracy_m} required />
      </div>
      <div>
        <Label htmlFor="live_location_minutes" hint="older positions show as last known">Live location counts for (minutes)</Label>
        <Input id="live_location_minutes" name="live_location_minutes" type="number" min={2} max={120} defaultValue={settings.live_location_minutes} required />
      </div>
      <div className="flex flex-col gap-3 sm:col-span-2 sm:flex-row sm:items-center">
        <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save"}</Button>
        {state.error && <Alert>{state.error}</Alert>}
        {state.ok && <Alert tone="green">{state.ok}</Alert>}
      </div>
    </form>
  );
}
