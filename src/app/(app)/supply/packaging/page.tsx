import Link from "next/link";
import type { Metadata } from "next";
import { Boxes, Plus } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date } from "@/lib/format";
import { todayIST } from "@/lib/gst";
import { PACKAGING_PROJECT_STATUS, PACKAGING_STAGE } from "@/lib/status";
import { Badge, Card, cn } from "@/components/ui";
import { LinkButton } from "@/components/chip";

export const metadata: Metadata = { title: "Packaging" };

const VIEWS = [
  { key: "active", label: "In progress" },
  { key: "review", label: "Waiting for approval" },
  { key: "on_hold", label: "On hold" },
  { key: "done", label: "Done" },
  { key: "cancelled", label: "Cancelled" },
] as const;

type Piece = { item_id: string; project_id: string; stage: string };

export default async function PackagingPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { profile } = await requireRole("super_admin", "manager", "warehouse");
  const { view: v } = await searchParams;
  const view = VIEWS.find((x) => x.key === v)?.key ?? "active";
  const supabase = await createClient();
  const [{ data: projects }, { data: pieces }] = await Promise.all([
    supabase.from("packaging_projects").select("id, project_no, name, status, target_date, created_at, products(name, sku)").order("created_at", { ascending: false }).limit(300),
    supabase.from("packaging_item_status").select("item_id, project_id, stage"),
  ]);
  const byProject = new Map<string, Piece[]>();
  for (const p of (pieces ?? []) as Piece[]) {
    if (p.stage === "dropped") continue;
    byProject.set(p.project_id, [...(byProject.get(p.project_id) ?? []), p]);
  }
  const rows = (projects ?? []).filter((p) =>
    view === "review" ? p.status === "active" && (byProject.get(p.id) ?? []).some((x) => x.stage === "in_review")
    : view === "active" ? p.status === "active" : p.status === view);
  const waiting = (projects ?? []).filter((p) => p.status === "active" && (byProject.get(p.id) ?? []).some((x) => x.stage === "in_review")).length;
  const today = todayIST();
  const isOffice = profile.role !== "warehouse";

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {VIEWS.map((x) => (
            <Link key={x.key} href={x.key === "active" ? "/supply/packaging" : `/supply/packaging?view=${x.key}`}
              className={cn("rounded-full border px-3 py-1 text-xs font-medium", view === x.key ? "border-primary bg-primary text-on-fill" : "border-slate-300 hover:border-slate-400")}>
              {x.label}{x.key === "review" && waiting > 0 ? ` · ${waiting}` : ""}
            </Link>
          ))}
        </div>
        {isOffice && <LinkButton href="/supply/packaging/new" className="bg-primary text-on-fill hover:bg-primary-hover"><Plus className="size-4" /> New packaging project</LinkButton>}
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr><th className="px-4 py-2.5">Project</th><th className="px-3 py-2.5">Pieces</th><th className="hidden px-3 py-2.5 md:table-cell">Progress</th><th className="px-4 py-2.5 text-right">Needed by</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && (
              <tr><td colSpan={4} className="px-4 py-12 text-center text-slate-500"><Boxes className="mx-auto mb-2 size-8 text-slate-300" />No packaging projects here.{isOffice && view === "active" && <> <Link href="/supply/packaging/new" className="font-medium text-fuchsia-700 underline">Start one</Link> for a product whose box, manual or labels are being designed.</>}</td></tr>
            )}
            {rows.map((p) => {
              const ps = byProject.get(p.id) ?? [];
              const prod = p.products as unknown as { name: string; sku: string } | null;
              const approved = ps.filter((x) => ["approved", "ready", "ordered"].includes(x.stage)).length;
              const counts = new Map<string, number>();
              for (const x of ps) counts.set(x.stage, (counts.get(x.stage) ?? 0) + 1);
              const late = p.target_date && p.target_date < today && p.status === "active" && ps.some((x) => x.stage !== "ordered");
              const st = PACKAGING_PROJECT_STATUS[p.status];
              return (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5">
                    <Link href={`/supply/packaging/${p.id}`} className="font-medium hover:underline">{p.name}</Link>
                    <div className="text-xs text-slate-500"><span className="font-mono">{p.project_no}</span>{prod ? ` · ${prod.name}` : ""}</div>
                    {p.status !== "active" && <div className="mt-1"><Badge tone={st.tone}>{st.label}</Badge></div>}
                  </td>
                  <td className="px-3 py-2.5">
                    {ps.length === 0 ? <span className="text-slate-400">None yet</span> : <><span className="tabular font-semibold">{approved}</span> <span className="text-slate-500">of {ps.length} approved</span></>}
                  </td>
                  <td className="hidden px-3 py-2.5 md:table-cell">
                    <div className="flex flex-wrap gap-1">
                      {Object.keys(PACKAGING_STAGE).filter((k) => counts.get(k)).map((k) => (
                        <Badge key={k} tone={PACKAGING_STAGE[k].tone} icon={false}>{counts.get(k)} · {PACKAGING_STAGE[k].label}</Badge>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-right">{p.target_date ? <Badge tone={late ? "red" : "blue"}>{late ? "Late · " : ""}{date(p.target_date)}</Badge> : <span className="text-slate-400">—</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}
