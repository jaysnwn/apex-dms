import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { Boxes, Pencil, Plus } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, dateTime, qty } from "@/lib/format";
import { todayIST } from "@/lib/gst";
import { CURRENCY_SIGN, PACKAGING_EVENT, PACKAGING_KIND, PACKAGING_PROJECT_STATUS, PACKAGING_STAGE } from "@/lib/status";
import { Badge, Card } from "@/components/ui";
import { LinkButton } from "@/components/chip";
import { CommentBox, ProjectStatusButtons } from "../../packaging-actions";

export const metadata: Metadata = { title: "Packaging project" };

type Piece = {
  item_id: string; kind: string; name: string; sku: string; qty_per_unit: number; stage: string; sort_order: number;
  approved_version_no: number | null; latest_version_no: number | null; latest_version_status: string | null;
  sample_status: string | null; ordered_qty: number; last_po_no: string | null; last_order_id: string | null;
};

export default async function PackagingProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { profile } = await requireRole("super_admin", "manager", "warehouse");
  const { id } = await params;
  const supabase = await createClient();
  const { data: p } = await supabase.from("packaging_projects").select("*, products(id, name, sku)").eq("id", id).maybeSingle();
  if (!p) notFound();
  const [{ data: pieces }, { data: events }, { data: people }, { data: quotes }] = await Promise.all([
    supabase.from("packaging_item_status").select("*").eq("project_id", id).order("sort_order"),
    supabase.from("packaging_events").select("id, action, note, item_id, created_by, created_at").eq("project_id", id).order("created_at", { ascending: false }).limit(60),
    supabase.from("tenant_people").select("id, full_name"),
    supabase.from("packaging_quotes").select("item_id, currency, unit_price, qty, suppliers(name)").eq("is_chosen", true),
  ]);
  const uMap = new Map((people ?? []).map((u) => [u.id as string, u.full_name as string]));
  const rows = ((pieces ?? []) as unknown as Piece[]);
  const active = rows.filter((r) => r.stage !== "dropped");
  const nameOf = new Map(rows.map((r) => [r.item_id, r.name]));
  const chosen = new Map((quotes ?? []).map((q) => [q.item_id as string, q]));
  const prod = p.products as unknown as { id: string; name: string; sku: string } | null;
  const st = PACKAGING_PROJECT_STATUS[p.status];
  const isOffice = profile.role !== "warehouse";
  const open = p.status === "active" || p.status === "on_hold";
  const late = p.target_date && p.target_date < todayIST() && p.status === "active";
  const count = (stages: string[]) => active.filter((r) => stages.includes(r.stage)).length;

  return (
    <>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{p.name}</h2>
            <Badge tone={st.tone}>{st.label}</Badge>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            <span className="font-mono">{p.project_no}</span>
            {prod && <> · <Link href={`/products/${prod.id}`} className="font-medium text-slate-900 hover:underline">{prod.name}</Link> <span className="font-mono text-xs text-slate-500">{prod.sku}</span></>}
          </p>
          <p className="text-sm text-slate-500">
            {p.target_date ? <>Needed by <span className={late ? "font-medium text-red-700" : undefined}>{date(p.target_date)}</span>{late ? " (late)" : ""}</> : "No date set"}
            {" · "}started {date(p.created_at)}
          </p>
        </div>
        {isOffice && (
          <div className="flex flex-wrap gap-2">
            {open && <LinkButton href={`/supply/packaging/${id}/items/new`} className="bg-primary text-on-fill hover:bg-primary-hover"><Plus className="size-4" /> Add piece</LinkButton>}
            {open && <LinkButton href={`/supply/packaging/${id}/edit`} variant="secondary"><Pencil className="size-4" /> Edit</LinkButton>}
            <ProjectStatusButtons projectId={id} status={p.status} />
          </div>
        )}
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          {p.brief && (
            <Card className="p-5">
              <h3 className="mb-2 font-semibold">Brief</h3>
              <p className="whitespace-pre-line text-sm text-slate-700">{p.brief}</p>
              {p.notes && <p className="mt-3 whitespace-pre-line text-sm text-slate-500">{p.notes}</p>}
            </Card>
          )}

          <Card className="overflow-x-auto">
            <div className="border-b border-slate-100 px-4 py-3">
              <h3 className="font-semibold">Pieces</h3>
              <p className="text-sm text-slate-500">Each piece moves from design to approval, sample and order. Open one to work on it.</p>
            </div>
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <tr><th className="px-4 py-2.5">Piece</th><th className="px-3 py-2.5">Stage</th><th className="hidden px-3 py-2.5 md:table-cell">Design</th>{isOffice && <th className="hidden px-3 py-2.5 lg:table-cell">Chosen quote</th>}<th className="px-4 py-2.5 text-right">Ordered</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.length === 0 && (
                  <tr><td colSpan={5} className="px-4 py-12 text-center text-slate-500"><Boxes className="mx-auto mb-2 size-8 text-slate-300" />No pieces yet.{isOffice && open && <> <Link href={`/supply/packaging/${id}/items/new`} className="font-medium text-fuchsia-700 underline">Add the first one</Link>: box, insert, manual, sticker or master carton.</>}</td></tr>
                )}
                {rows.map((r) => {
                  const sg = PACKAGING_STAGE[r.stage];
                  const q = chosen.get(r.item_id);
                  return (
                    <tr key={r.item_id} className={r.stage === "dropped" ? "text-slate-400" : "hover:bg-slate-50"}>
                      <td className="px-4 py-2.5">
                        <Link href={`/supply/packaging/items/${r.item_id}`} className="font-medium hover:underline">{r.name}</Link>
                        <div className="text-xs text-slate-500">{PACKAGING_KIND[r.kind]} · <span className="font-mono">{r.sku}</span>{Number(r.qty_per_unit) !== 1 ? ` · ${qty(Number(r.qty_per_unit))} per product` : ""}</div>
                      </td>
                      <td className="px-3 py-2.5"><Badge tone={sg.tone}>{sg.label}</Badge></td>
                      <td className="hidden px-3 py-2.5 md:table-cell">
                        {r.approved_version_no ? <span>v{r.approved_version_no} approved</span> : <span className="text-slate-400">—</span>}
                        {r.latest_version_no && r.latest_version_no !== r.approved_version_no && <div className="text-xs text-slate-500">v{r.latest_version_no} in progress</div>}
                      </td>
                      {isOffice && (
                        <td className="hidden px-3 py-2.5 lg:table-cell">
                          {q ? <>{(q.suppliers as unknown as { name: string } | null)?.name}<div className="tabular text-xs text-slate-500">{CURRENCY_SIGN[q.currency]}{Number(q.unit_price)} × {qty(Number(q.qty))}</div></> : <span className="text-slate-400">—</span>}
                        </td>
                      )}
                      <td className="tabular px-4 py-2.5 text-right">
                        {Number(r.ordered_qty) > 0 ? <>{qty(Number(r.ordered_qty))}{r.last_order_id && <div><Link href={`/supply/orders/${r.last_order_id}`} className="font-mono text-xs hover:underline">{r.last_po_no}</Link></div>}</> : <span className="text-slate-400">—</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="p-5">
            <h3 className="mb-3 font-semibold">Progress</h3>
            <dl className="tabular space-y-1.5 text-sm">
              <R k="Pieces" v={String(active.length)} />
              <R k="Waiting for approval" v={String(count(["in_review"]))} />
              <R k="Changes asked" v={String(count(["changes"]))} />
              <R k="Design approved" v={`${count(["approved", "ready", "ordered"])} of ${active.length}`} />
              <R k="Sample approved" v={`${count(["ready", "ordered"])} of ${active.length}`} />
              <R k="Ordered" v={`${count(["ordered"])} of ${active.length}`} />
            </dl>
          </Card>

          <Card className="p-5">
            <h3 className="mb-2 font-semibold">History</h3>
            {isOffice && open && <CommentBox projectId={id} itemId={null} />}
            <ol className="mt-3 space-y-2 text-sm">
              {(events ?? []).map((e) => (
                <li key={e.id}>
                  <span className="font-medium">{PACKAGING_EVENT[e.action] ?? e.action}</span>
                  {e.item_id && <> · <Link href={`/supply/packaging/items/${e.item_id}`} className="hover:underline">{nameOf.get(e.item_id) ?? "piece"}</Link></>}
                  {e.note && <div className="whitespace-pre-line text-slate-700">{e.note}</div>}
                  <div className="text-xs text-slate-500">{dateTime(e.created_at)} · {uMap.get(e.created_by ?? "") ?? "—"}</div>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}

function R({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between"><dt className="text-slate-500">{k}</dt><dd className="font-medium">{v}</dd></div>;
}
