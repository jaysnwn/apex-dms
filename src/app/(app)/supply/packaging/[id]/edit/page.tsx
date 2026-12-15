import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PackagingProjectForm } from "../../../packaging-forms";

export const metadata: Metadata = { title: "Edit packaging project" };

export default async function EditPackagingProjectPage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole("super_admin", "manager");
  const { id } = await params;
  const supabase = await createClient();
  const { data: p } = await supabase.from("packaging_projects").select("*").eq("id", id).maybeSingle();
  if (!p) notFound();
  if (p.status === "done" || p.status === "cancelled") redirect(`/supply/packaging/${id}`);
  const [{ data: products }, { data: taken }, { count: pieces }] = await Promise.all([
    supabase.from("products").select("id, name, sku").is("item_type", null).eq("is_active", true).order("name"),
    supabase.from("packaging_projects").select("product_id").neq("status", "cancelled").neq("id", id),
    supabase.from("packaging_items").select("id", { count: "exact", head: true }).eq("project_id", id),
  ]);
  const used = new Set((taken ?? []).map((t) => t.product_id));
  return (
    <PackagingProjectForm
      products={(products ?? []).filter((x) => !used.has(x.id))}
      initial={{ projectId: id, productId: p.product_id, name: p.name, brief: p.brief ?? "", targetDate: p.target_date, notes: p.notes ?? "", locked: (pieces ?? 0) > 0 }}
    />
  );
}
