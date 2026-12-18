import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PackagingItemForm } from "../../../../packaging-forms";

export const metadata: Metadata = { title: "Edit packaging piece" };

export default async function EditPackagingItemPage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole("super_admin", "manager");
  const { id } = await params;
  const supabase = await createClient();
  const { data: i } = await supabase.from("packaging_items").select("*, packaging_projects(status, products(sku))").eq("id", id).maybeSingle();
  if (!i) notFound();
  const proj = i.packaging_projects as unknown as { status: string; products: { sku: string } | null };
  if (i.status !== "active" || proj.status === "done" || proj.status === "cancelled") redirect(`/supply/packaging/items/${id}`);
  const [{ data: products }, { data: taken }, { data: versions }] = await Promise.all([
    supabase.from("products").select("id, name, sku").eq("item_type", "packaging").eq("is_active", true).order("name"),
    supabase.from("packaging_items").select("product_id").eq("status", "active").neq("id", id),
    supabase.from("packaging_versions").select("id").eq("item_id", id),
  ]);
  const vIds = (versions ?? []).map((v) => v.id);
  const { count: onOrders } = vIds.length
    ? await supabase.from("supply_order_lines").select("id", { count: "exact", head: true }).in("packaging_version_id", vIds)
    : { count: 0 };
  const used = new Set((taken ?? []).map((t) => t.product_id));
  const s = (v: number | string | null) => (v == null ? "" : String(v));
  return (
    <PackagingItemForm
      projectId={i.project_id}
      productSku={(proj.products?.sku ?? "").toUpperCase()}
      packagingProducts={(products ?? []).filter((x) => !used.has(x.id))}
      initial={{
        itemId: id, kind: i.kind, name: i.name, qtyPerUnit: Number(i.qty_per_unit), productId: i.product_id, onOrders: (onOrders ?? 0) > 0,
        specs: {
          length_mm: s(i.length_mm), width_mm: s(i.width_mm), height_mm: s(i.height_mm), material: s(i.material), gsm: s(i.gsm),
          printing: s(i.printing), finish: s(i.finish), print_text: s(i.print_text), spec_notes: s(i.spec_notes),
        },
      }}
    />
  );
}
