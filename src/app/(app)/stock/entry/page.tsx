import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { getBrandContext } from "@/lib/brand";
import { warehouseOr } from "@/lib/warehouse-scope";
import { todayIST } from "@/lib/gst";
import { EntryForms } from "./entry-forms";
import type { PickedProduct } from "@/components/product-picker";
import { ENTRY_TYPE_KEYS, type EntryType } from "./entry-types";

export const metadata: Metadata = { title: "Stock entry" };

// Stock of every brand is entered from one screen: the product decides the brand,
// and the warehouse may be the shared one.
export default async function StockEntryPage({ searchParams }: { searchParams: Promise<{ type?: string; product?: string; warehouse?: string }> }) {
  const { profile } = await requireRole("super_admin", "manager", "warehouse");
  const { type, product, warehouse } = await searchParams;
  const ctx = await getBrandContext();

  const supabase = await createClient();
  const isId = (v?: string) => /^[0-9a-f-]{36}$/i.test(v ?? "");
  // Saleable warehouses first: the first one is the form's starting choice.
  const [{ data: warehouses }, { data: start }] = await Promise.all([
    supabase.from("warehouses").select("id, name, purpose").eq("is_active", true)
      .or(warehouseOr(ctx.brands.map((b) => b.id))).order("purpose", { nullsFirst: true }).order("name"),
    isId(product) ? supabase.from("catalog").select("id, name, sku, brand_name, unit_code").eq("id", product!).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const isMgr = profile.role === "super_admin" || profile.role === "manager";
  const allowed = ENTRY_TYPE_KEYS.filter((k) => isMgr || k !== "adjustment");
  const initial = (allowed as string[]).includes(type ?? "") ? (type as EntryType) : "stock_in";

  return (
    <EntryForms
      brandId={ctx.current?.id ?? null}
      brandName={ctx.current?.name ?? "This company"}
      warehouses={(warehouses ?? []).map((w) => ({ id: w.id, name: w.purpose ? `${w.name} (not for sale)` : w.name }))}
      initialProduct={start as PickedProduct | null}
      initialWarehouse={(warehouses ?? []).some((w) => w.id === warehouse) ? warehouse : undefined}
      initialType={initial}
      allowed={allowed}
      canSetCost={profile.role !== "warehouse"}
      today={todayIST()}
    />
  );
}
