import Link from "next/link";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Alert } from "@/components/ui";
import { PackingForm, type PackProduct } from "../../costing-actions";

export const metadata: Metadata = { title: "Record packing" };

export default async function NewPackingPage({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  const { profile } = await requireRole("super_admin", "manager", "warehouse");
  const sp = await searchParams;
  const supabase = await createClient();
  const [{ data: bom }, { data: warehouses }, { data: plans }] = await Promise.all([
    supabase.from("product_bom").select("product_id, component_id, role, qty_per_unit"),
    supabase.from("warehouses").select("id, name").eq("is_active", true).eq("purpose", "production").order("name"),
    profile.role === "warehouse" ? Promise.resolve({ data: [] as never[] }) : supabase.from("product_costing").select("product_id, labour_per_unit"),
  ]);
  const ids = [...new Set((bom ?? []).flatMap((b) => [b.product_id as string, b.component_id as string]))];
  const whIds = (warehouses ?? []).map((w) => w.id);
  const [{ data: products }, { data: stock }] = await Promise.all([
    ids.length ? supabase.from("products").select("id, name, sku").in("id", ids) : Promise.resolve({ data: [] as never[] }),
    ids.length && whIds.length ? supabase.from("stock_on_hand").select("product_id, warehouse_id, on_hand").in("warehouse_id", whIds).in("product_id", ids) : Promise.resolve({ data: [] as never[] }),
  ]);
  const pMap = new Map((products ?? []).map((p) => [p.id as string, p]));
  const labour = new Map((plans ?? []).map((p) => [p.product_id as string, p.labour_per_unit != null ? Number(p.labour_per_unit) : null]));
  const byProduct = new Map<string, PackProduct>();
  for (const b of bom ?? []) {
    const fin = pMap.get(b.product_id as string);
    const comp = pMap.get(b.component_id as string);
    if (!fin || !comp) continue;
    const cur = byProduct.get(fin.id) ?? { id: fin.id, name: fin.name, sku: fin.sku, labour: labour.get(fin.id) ?? null, bom: [] };
    cur.bom.push({ componentId: comp.id, name: comp.name, role: b.role as string, perUnit: Number(b.qty_per_unit) });
    byProduct.set(fin.id, cur);
  }
  const list = [...byProduct.values()].sort((a, b) => a.name.localeCompare(b.name));
  const onHand: Record<string, number> = {};
  for (const s of stock ?? []) onHand[`${s.warehouse_id}:${s.product_id}`] = Number(s.on_hand ?? 0);

  if ((warehouses ?? []).length === 0) return <Alert tone="amber">Add a packing warehouse first (a warehouse with the purpose Production / packing). <Link href="/stock/warehouses" className="font-semibold underline">Warehouses</Link></Alert>;
  if (list.length === 0) return <Alert tone="amber">No product says what it is made of yet. Open a product&apos;s <Link href="/supply/costing?view=all" className="font-semibold underline">cost sheet</Link> and add its parts and packaging.</Alert>;
  return <PackingForm products={list} warehouses={warehouses ?? []} stock={onHand} initialProductId={sp.product && byProduct.has(sp.product) ? sp.product : null} />;
}
