import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PackagingItemForm } from "../../../../packaging-forms";

export const metadata: Metadata = { title: "New packaging piece" };

export default async function NewPackagingItemPage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole("super_admin", "manager");
  const { id } = await params;
  const supabase = await createClient();
  const { data: p } = await supabase.from("packaging_projects").select("id, status, products(sku)").eq("id", id).maybeSingle();
  if (!p) notFound();
  if (p.status === "done" || p.status === "cancelled") redirect(`/supply/packaging/${id}`);
  const [{ data: products }, { data: taken }] = await Promise.all([
    supabase.from("products").select("id, name, sku").eq("item_type", "packaging").eq("is_active", true).order("name"),
    supabase.from("packaging_items").select("product_id").eq("status", "active"),
  ]);
  const used = new Set((taken ?? []).map((t) => t.product_id));
  const sku = (p.products as unknown as { sku: string } | null)?.sku ?? "";
  return <PackagingItemForm projectId={id} productSku={sku.toUpperCase()} packagingProducts={(products ?? []).filter((x) => !used.has(x.id))} />;
}
