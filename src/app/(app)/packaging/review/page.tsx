import Link from "next/link";
import type { Metadata } from "next";
import { CheckCircle2 } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { dateTime } from "@/lib/format";
import { PACKAGING_KIND } from "@/lib/status";
import { Card } from "@/components/ui";

export const metadata: Metadata = { title: "Designs to review" };

// Every design sent for approval, across all products, oldest first.
export default async function DesignsToReviewPage() {
  await requireRole("super_admin");
  const supabase = await createClient();
  const { data: versions } = await supabase.from("packaging_versions")
    .select("id, item_id, version_no, summary, submitted_by, submitted_at, packaging_files(id)")
    .eq("status", "in_review").order("submitted_at").limit(300);
  const itemIds = [...new Set((versions ?? []).map((v) => v.item_id))];
  const [{ data: items }, { data: people }] = await Promise.all([
    itemIds.length
      ? supabase.from("packaging_items").select("id, name, kind, project_id, packaging_projects(project_no, products(name))").in("id", itemIds)
      : Promise.resolve({ data: [] as never[] }),
    supabase.from("tenant_people").select("id, full_name"),
  ]);
  const itemMap = new Map((items ?? []).map((i) => [i.id as string, i]));
  const who = new Map((people ?? []).map((u) => [u.id as string, u.full_name as string]));

  return (
    <Card className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
          <tr><th className="px-4 py-2.5">Piece</th><th className="px-3 py-2.5">Product</th><th className="px-3 py-2.5">Design</th><th className="hidden px-3 py-2.5 md:table-cell">Sent</th><th className="px-4 py-2.5 text-right">Files</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {(versions ?? []).length === 0 && (
            <tr><td colSpan={5} className="px-4 py-12 text-center text-slate-500"><CheckCircle2 className="mx-auto mb-2 size-8 text-slate-300" />No designs waiting for approval.</td></tr>
          )}
          {(versions ?? []).map((v) => {
            const it = itemMap.get(v.item_id);
            const pr = it?.packaging_projects as unknown as { project_no: string; products: { name: string } } | undefined;
            return (
              <tr key={v.id} className="hover:bg-slate-50">
                <td className="px-4 py-2.5">
                  <Link href={`/packaging/items/${v.item_id}`} className="font-medium hover:underline">{it?.name ?? "Piece"}</Link>
                  <div className="text-xs text-slate-500">{PACKAGING_KIND[it?.kind ?? "other"]}</div>
                </td>
                <td className="px-3 py-2.5"><div>{pr?.products?.name ?? "—"}</div><div className="font-mono text-xs text-slate-500">{pr?.project_no}</div></td>
                <td className="px-3 py-2.5"><span className="font-medium">v{v.version_no}</span>{v.summary && <div className="text-xs text-slate-500">{v.summary}</div>}</td>
                <td className="hidden px-3 py-2.5 text-xs text-slate-600 md:table-cell">{v.submitted_at ? dateTime(v.submitted_at) : "—"}{v.submitted_by && <div>{who.get(v.submitted_by) ?? ""}</div>}</td>
                <td className="tabular px-4 py-2.5 text-right">{((v.packaging_files as unknown as { id: string }[]) ?? []).length}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}
