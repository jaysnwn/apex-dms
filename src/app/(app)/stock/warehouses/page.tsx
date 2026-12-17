import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, Input, Label, Select } from "@/components/ui";
import { addLocation, saveWarehouse } from "../actions";
import { brandScope, getBrandContext } from "@/lib/brand";
import { BrandBadge } from "@/components/brand-badge";
import { warehouseOr } from "@/lib/warehouse-scope";
import { getBusinessSettings } from "@/lib/business";
import { WAREHOUSE_PURPOSE } from "@/lib/status";

export const metadata: Metadata = { title: "Warehouses" };

export default async function WarehousesPage() {
  const { profile } = await requireRole("super_admin", "manager", "billing", "warehouse");
  const canEdit = profile.role === "super_admin" || profile.role === "manager";
  const supabase = await createClient();
  const ctx = await getBrandContext();
  const scope = await brandScope();
  const brandOf = new Map(ctx.brands.map((b) => [b.id, b]));
  const { supplyChain } = await getBusinessSettings();
  const [{ data: warehouses }, { data: locations }] = await Promise.all([
    supabase.from("warehouses").select("id, name, address, is_active, brand_id, purpose, site").or(warehouseOr(scope)).order("name"),
    supabase.from("warehouse_locations").select("id, warehouse_id, code, description").order("code"),
  ]);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-4">
        {(warehouses ?? []).map((w) => {
          const locs = (locations ?? []).filter((l) => l.warehouse_id === w.id);
          return (
            <Card key={w.id} className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 font-semibold">{w.name} {w.brand_id ? <BrandBadge name={brandOf.get(w.brand_id)?.name ?? ""} code={brandOf.get(w.brand_id)?.code} /> : <BrandBadge name="All brands" />}</h2>
                  {w.address && <p className="text-sm text-slate-500">{w.address}</p>}
                  {(w.purpose || (supplyChain && w.site)) && (
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-500">
                      {w.site && <>Site {w.site}</>}
                      {w.purpose ? <Badge tone={w.purpose === "rejected" ? "red" : w.purpose === "qc_hold" ? "amber" : "blue"}>{WAREHOUSE_PURPOSE[w.purpose]}</Badge> : <Badge tone="green">Saleable stock</Badge>}
                    </p>
                  )}
                </div>
                {w.is_active ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}
              </div>

              <div className="mt-4">
                <div className="mb-2 text-sm font-medium text-slate-700">Racks / shelves ({locs.length})</div>
                {locs.length === 0 ? (
                  <p className="text-sm text-slate-500">None yet. Racks are also created when you type one on a product.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {locs.map((l) => (
                      <span key={l.id} title={l.description ?? undefined} className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">{l.code}</span>
                    ))}
                  </div>
                )}
              </div>

              {canEdit && (
                <details className="mt-4">
                  <summary className="cursor-pointer text-sm font-medium text-accent-700">Edit warehouse / add rack</summary>
                  <div className="mt-3 grid gap-4 sm:grid-cols-2">
                    <ActionForm action={saveWarehouse} submitLabel="Save">
                      <input type="hidden" name="id" value={w.id} />
                      <div className="space-y-2">
                        <Input name="name" defaultValue={w.name} required aria-label="Name" />
                        <Input name="address" defaultValue={w.address ?? ""} placeholder="Address" aria-label="Address" />
                        {supplyChain && <SupplyFields site={w.site} purpose={w.purpose} />}
                        <Select name="is_active" defaultValue={String(w.is_active)} aria-label="Status">
                          <option value="true">Active</option>
                          <option value="false">Inactive</option>
                        </Select>
                      </div>
                    </ActionForm>
                    <ActionForm action={addLocation} submitLabel="Add rack">
                      <input type="hidden" name="warehouse_id" value={w.id} />
                      <div className="space-y-2">
                        <Input name="code" placeholder="Rack code, e.g. R2-S3" required className="uppercase" aria-label="Rack code" />
                        <Input name="description" placeholder="Description (optional)" aria-label="Description" />
                      </div>
                    </ActionForm>
                  </div>
                </details>
              )}
            </Card>
          );
        })}
      </div>

      {canEdit && (
        <Card className="h-fit p-5">
          <h2 className="mb-1 font-semibold">Add a warehouse</h2>
          <p className="mb-3 text-xs text-slate-500">A shared warehouse holds stock of every brand; stock reports can still be taken brand by brand. A brand-only warehouse accepts just that brand.</p>
          <ActionForm action={saveWarehouse} submitLabel="Add warehouse">
            <div className="space-y-3">
              <div>
                <Label htmlFor="wh-brand">Holds stock of</Label>
                <Select id="wh-brand" name="brand_id" defaultValue="shared">
                  <option value="shared">Shared — all brands</option>
                  {ctx.brands.map((b) => <option key={b.id} value={b.id}>{b.name} only</option>)}
                </Select>
              </div>
              <div>
                <Label htmlFor="wh-name">Name</Label>
                <Input id="wh-name" name="name" required />
              </div>
              <div>
                <Label htmlFor="wh-address" hint="optional">Address</Label>
                <Input id="wh-address" name="address" />
              </div>
              {supplyChain && <SupplyFields site={null} purpose={null} labelled />}
            </div>
          </ActionForm>
        </Card>
      )}
    </div>
  );
}

// Where the supply chain is on: the site a warehouse belongs to, and what its stock is for.
function SupplyFields({ site, purpose, labelled }: { site: string | null; purpose: string | null; labelled?: boolean }) {
  return (
    <>
      <input type="hidden" name="supply_fields" value="1" />
      <div>
        {labelled && <Label htmlFor="wh-site" hint="e.g. Delhi, Sangamner">Site</Label>}
        <Input id={labelled ? "wh-site" : undefined} name="site" defaultValue={site ?? ""} placeholder="Site, e.g. Delhi" aria-label={labelled ? undefined : "Site"} maxLength={60} />
      </div>
      <div>
        {labelled && <Label htmlFor="wh-purpose">Stock here is</Label>}
        <Select id={labelled ? "wh-purpose" : undefined} name="purpose" defaultValue={purpose ?? "saleable"} aria-label={labelled ? undefined : "Stock here is"}>
          <option value="saleable">Saleable stock</option>
          {Object.entries(WAREHOUSE_PURPOSE).map(([k, v]) => <option key={k} value={k}>{v} (not for sale)</option>)}
        </Select>
      </div>
    </>
  );
}
