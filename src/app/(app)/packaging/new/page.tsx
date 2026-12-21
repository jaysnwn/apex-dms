import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PackagingProjectForm } from "@/app/(app)/packaging/packaging-forms";

export const metadata: Metadata = { title: "New packaging project" };

export default async function NewPackagingProjectPage({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  await requireRole("super_admin");
  const sp = await searchParams;
  const supabase = await createClient();
  const [{ data: products }, { data: taken }] = await Promise.all([
    supabase.from("products").select("id, name, sku").is("item_type", null).eq("is_active", true).order("name"),
    supabase.from("packaging_projects").select("product_id").neq("status", "cancelled"),
  ]);
  const used = new Set((taken ?? []).map((t) => t.product_id));
  const free = (products ?? []).filter((p) => !used.has(p.id));
  const start = free.find((p) => p.id === sp.product);
  return <PackagingProjectForm products={free} initial={start ? { projectId: "", productId: start.id, name: `${start.name} packaging`, brief: "", targetDate: null, notes: "", locked: false } : undefined} />;
}
