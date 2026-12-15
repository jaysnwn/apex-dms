import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { Download, FileText, Pencil, ShoppingCart } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { privateMediaLinks } from "@/lib/media";
import { date, dateTime, inr, qty } from "@/lib/format";
import { todayIST } from "@/lib/gst";
import {
  CURRENCY_SIGN, PACKAGING_EVENT, PACKAGING_FILE_KIND, PACKAGING_KIND, PACKAGING_SAMPLE_KIND, PACKAGING_SAMPLE_STATUS, PACKAGING_STAGE,
  PACKAGING_VERSION_STATUS, SUPPLY_ORDER_STATUS,
} from "@/lib/status";
import { Alert, Badge, Card } from "@/components/ui";
import { LinkButton } from "@/components/chip";
import {
  ChooseQuoteButton, CommentBox, DecideSampleButtons, DeleteQuoteButton, ItemStatusButton, NewVersionButton, QuoteButton, RemoveFileButton,
  SampleButton, UploadFilesButton, VersionButtons, type QuoteRow,
} from "../../../packaging-actions";

export const metadata: Metadata = { title: "Packaging piece" };

type FileRow = { id: string; version_id: string | null; sample_id: string | null; kind: string; path: string; file_name: string; size_bytes: number | null; created_at: string };
const PICTURE = /\.(jpe?g|png|webp)$/i;

export default async function PackagingItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { profile, user } = await requireRole("super_admin", "manager", "warehouse");
  const { id } = await params;
  const supabase = await createClient();
  const { data: it } = await supabase.from("packaging_items").select("*, packaging_projects(id, project_no, name, status, products(name))").eq("id", id).maybeSingle();
  if (!it) notFound();
  const isOffice = profile.role !== "warehouse";
  const isAdmin = profile.role === "super_admin";
  const [{ data: status }, { data: versions }, { data: files }, { data: samples }, { data: quotes }, { data: lines }, { data: events }, { data: people }, { data: suppliers }] = await Promise.all([
    supabase.from("packaging_item_status").select("stage, sku, product_name, approved_version_id, approved_version_no").eq("item_id", id).maybeSingle(),
    supabase.from("packaging_versions").select("*").eq("item_id", id).order("version_no", { ascending: false }),
    supabase.from("packaging_files").select("id, version_id, sample_id, kind, path, file_name, size_bytes, created_at").eq("item_id", id).order("created_at"),
    supabase.from("packaging_samples").select("*, suppliers(name)").eq("item_id", id).order("created_at", { ascending: false }),
    isOffice ? supabase.from("packaging_quotes").select("*, suppliers(name)").eq("item_id", id).order("quote_date", { ascending: false }).order("created_at", { ascending: false }) : Promise.resolve({ data: [] as never[] }),
    supabase.from("supply_order_lines").select("id, qty, unit_price, received_qty, packaging_version_id, supply_orders(id, po_no, status, order_date, currency)").eq("product_id", it.product_id),
    supabase.from("packaging_events").select("id, action, note, version_id, created_by, created_at").eq("item_id", id).order("created_at", { ascending: false }).limit(60),
    supabase.from("tenant_people").select("id, full_name"),
    isOffice ? supabase.from("suppliers").select("id, name, currency").eq("is_active", true).order("name") : Promise.resolve({ data: [] as never[] }),
  ]);

  const proj = it.packaging_projects as unknown as { id: string; project_no: string; name: string; status: string; products: { name: string } | null };
  const uMap = new Map((people ?? []).map((u) => [u.id as string, u.full_name as string]));
  const vNo = new Map((versions ?? []).map((v) => [v.id as string, v.version_no as number]));
  const fileRows = (files ?? []) as FileRow[];
  const links = privateMediaLinks("packaging-files", fileRows.map((f) => f.path));
  const filesOf = (key: "version_id" | "sample_id", v: string) => fileRows.filter((f) => f[key] === v);
  const open = it.status === "active" && (proj.status === "active" || proj.status === "on_hold");
  const work = isOffice && open;
  const stage = PACKAGING_STAGE[status?.stage ?? "not_started"];
  const openVersion = (versions ?? []).find((v) => v.status === "draft" || v.status === "in_review");
  const nextNo = ((versions ?? [])[0]?.version_no ?? 0) + 1;
  const sampleable = (versions ?? []).filter((v) => v.status === "approved" || v.status === "in_review");
  const approvedId = status?.approved_version_id ?? null;
  const orderLines = (lines ?? []).map((l) => ({ ...l, o: l.supply_orders as unknown as { id: string; po_no: string; status: string; order_date: string; currency: string } }))
    .filter((l) => l.o.status !== "cancelled").sort((a, b) => b.o.order_date.localeCompare(a.o.order_date));
  const supplierList = (suppliers ?? []) as { id: string; name: string; currency: string | null }[];

  return (
    <>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{it.name}</h2>
            <Badge tone={stage.tone}>{stage.label}</Badge>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {PACKAGING_KIND[it.kind]} of <Link href={`/supply/packaging/${proj.id}`} className="font-medium text-slate-900 hover:underline">{proj.name}</Link> <span className="font-mono text-xs text-slate-500">{proj.project_no}</span>
          </p>
          <p className="text-sm text-slate-500">
            Bought as <Link href={`/products/${it.product_id}`} className="hover:underline">{status?.product_name}</Link> <span className="font-mono text-xs">{status?.sku}</span>
            {" · "}{qty(Number(it.qty_per_unit))} per product
          </p>
        </div>
        {isOffice && (
          <div className="flex flex-wrap gap-2">
            {open && approvedId && <LinkButton href={`/supply/orders/new?packaging=${id}`} className="bg-primary text-on-fill hover:bg-primary-hover"><ShoppingCart className="size-4" /> Order v{status?.approved_version_no}</LinkButton>}
            {open && <LinkButton href={`/supply/packaging/items/${id}/edit`} variant="secondary"><Pencil className="size-4" /> Edit specs</LinkButton>}
            {(proj.status === "active" || proj.status === "on_hold") && <ItemStatusButton itemId={id} status={it.status} />}
          </div>
        )}
      </div>

      {proj.status === "done" || proj.status === "cancelled"
        ? <div className="mb-6"><Alert tone="blue">The project is {proj.status === "done" ? "done" : "cancelled"}: nothing here can change until it is reopened.</Alert></div>
        : it.status === "dropped"
          ? <div className="mb-6"><Alert tone="blue">This piece was dropped. Bring it back to work on it.</Alert></div>
          : isOffice && !approvedId && <div className="mb-6"><Alert tone="amber">This piece can be ordered once a design is approved: purchase orders print the approved design.</Alert></div>}

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          {/* Designs */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
              <div>
                <h3 className="font-semibold">Designs</h3>
                <p className="text-sm text-slate-500">Upload a version&apos;s files, send it for approval. Someone other than the sender approves it.</p>
              </div>
              {work && !openVersion && <NewVersionButton itemId={id} nextNo={nextNo} primary={nextNo === 1 || !approvedId} />}
            </div>
            {(versions ?? []).length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-slate-500">No design yet.{work ? " Start version 1 and upload the artwork, dieline or mockup." : ""}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {(versions ?? []).map((v) => {
                  const vs = PACKAGING_VERSION_STATUS[v.status];
                  const vf = filesOf("version_id", v.id);
                  const faded = v.status === "superseded" || v.status === "discarded";
                  return (
                    <li key={v.id} className={faded ? "px-4 py-4 opacity-70" : "px-4 py-4"}>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">v{v.version_no}</span>
                            <Badge tone={vs.tone}>{vs.label}</Badge>
                          </div>
                          {v.summary && <p className="mt-1 whitespace-pre-line text-sm text-slate-700">{v.summary}</p>}
                          <p className="mt-1 text-xs text-slate-500">
                            {[`started ${dateTime(v.created_at)} by ${uMap.get(v.created_by ?? "") ?? "—"}`,
                              v.submitted_at && `sent ${dateTime(v.submitted_at)} by ${uMap.get(v.submitted_by ?? "") ?? "—"}`,
                              v.decided_at && `${v.status === "changes_requested" ? "changes asked" : "decided"} ${dateTime(v.decided_at)} by ${uMap.get(v.decided_by ?? "") ?? "—"}`].filter(Boolean).join(" · ")}
                          </p>
                          {v.decision_note && <p className={v.status === "changes_requested" ? "mt-1 whitespace-pre-line text-sm text-red-700" : "mt-1 whitespace-pre-line text-sm text-slate-700"}>{v.decision_note}</p>}
                        </div>
                        {work && (v.status === "draft" || v.status === "in_review") && (
                          <div className="flex flex-wrap gap-2">
                            {v.status === "draft" && <UploadFilesButton itemId={id} versionId={v.id} />}
                            <VersionButtons versionId={v.id} status={v.status} hasFiles={vf.length > 0}
                              canDecide={v.submitted_by !== user.id || isAdmin} canWithdraw={v.submitted_by === user.id || isAdmin} />
                          </div>
                        )}
                      </div>
                      <Files files={vf} links={links} removable={work && v.status === "draft"} empty={v.status === "draft" ? "No files yet: upload the artwork before sending it." : "No files."} />
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {/* Proofs and samples */}
          <Card className="overflow-x-auto">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
              <div>
                <h3 className="font-semibold">Proofs and samples</h3>
                <p className="text-sm text-slate-500">Check the printer&apos;s proof or a physical sample against the design before the full print run.</p>
              </div>
              {work && sampleable.length > 0 && (
                <SampleButton itemId={id} suppliers={supplierList} defaultVersionId={approvedId ?? sampleable[0].id}
                  versions={sampleable.map((v) => ({ id: v.id, label: `v${v.version_no} · ${PACKAGING_VERSION_STATUS[v.status].label}` }))} />
              )}
            </div>
            {(samples ?? []).length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-slate-500">{sampleable.length ? "No proof or sample checked yet." : "Proofs and samples are checked once a design is sent for approval."}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {(samples ?? []).map((s) => {
                  const ss = PACKAGING_SAMPLE_STATUS[s.status];
                  const sf = filesOf("sample_id", s.id);
                  return (
                    <li key={s.id} className="px-4 py-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{PACKAGING_SAMPLE_KIND[s.kind]}</span>
                            <span className="text-sm text-slate-500">of v{vNo.get(s.version_id)}</span>
                            <Badge tone={ss.tone}>{ss.label}</Badge>
                          </div>
                          <p className="mt-1 text-xs text-slate-500">
                            {[(s.suppliers as unknown as { name: string } | null)?.name, s.received_on && `received ${date(s.received_on)}`,
                              s.decided_at && `${s.status} ${dateTime(s.decided_at)} by ${uMap.get(s.decided_by ?? "") ?? "—"}`].filter(Boolean).join(" · ")}
                          </p>
                          {s.notes && <p className="mt-1 whitespace-pre-line text-sm text-slate-700">{s.notes}</p>}
                          {s.decision_note && <p className={s.status === "rejected" ? "mt-1 whitespace-pre-line text-sm text-red-700" : "mt-1 whitespace-pre-line text-sm text-slate-700"}>{s.decision_note}</p>}
                        </div>
                        {work && (
                          <div className="flex flex-wrap gap-2">
                            {s.status === "pending" && <UploadFilesButton itemId={id} sampleId={s.id} defaultKind="photo" label="Add photos" />}
                            <DecideSampleButtons sampleId={s.id} status={s.status} isAdmin={isAdmin} />
                          </div>
                        )}
                      </div>
                      <Files files={sf} links={links} removable={work && s.status === "pending"} empty={s.status === "pending" ? "No photos yet." : ""} />
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {/* Printer quotes (office only) */}
          {isOffice && (
            <Card className="overflow-x-auto">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
                <div>
                  <h3 className="font-semibold">Printer quotes</h3>
                  <p className="text-sm text-slate-500">Prices without GST. The chosen quote fills the purchase order.</p>
                </div>
                {work && <QuoteButton itemId={id} suppliers={supplierList} />}
              </div>
              {(quotes ?? []).length === 0 ? (
                <p className="px-4 py-8 text-center text-sm text-slate-500">No quotes yet.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                    <tr><th className="px-4 py-2.5">Printer</th><th className="px-3 py-2.5 text-right">Quantity</th><th className="px-3 py-2.5 text-right">Per piece</th><th className="hidden px-3 py-2.5 text-right md:table-cell">Total</th><th className="hidden px-3 py-2.5 lg:table-cell">Terms</th><th className="px-4 py-2.5 text-right" /></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(quotes ?? []).map((q) => {
                      const sign = CURRENCY_SIGN[q.currency];
                      const expired = q.valid_until && q.valid_until < todayIST();
                      return (
                        <tr key={q.id} className={q.is_chosen ? "bg-primary/5" : undefined}>
                          <td className="px-4 py-2.5">
                            <div className="font-medium">{(q.suppliers as unknown as { name: string } | null)?.name}</div>
                            <div className="text-xs text-slate-500">{date(q.quote_date)}{q.notes ? ` · ${q.notes}` : ""}</div>
                          </td>
                          <td className="tabular px-3 py-2.5 text-right">{qty(Number(q.qty))}</td>
                          <td className="tabular px-3 py-2.5 text-right font-semibold">{sign}{Number(q.unit_price)}</td>
                          <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{q.currency === "INR" ? inr(Number(q.qty) * Number(q.unit_price), { decimals: false }) : `${sign}${(Number(q.qty) * Number(q.unit_price)).toLocaleString("en-IN")}`}</td>
                          <td className="hidden px-3 py-2.5 text-xs text-slate-500 lg:table-cell">
                            {[q.moq && `MOQ ${qty(Number(q.moq))}`, q.lead_days != null && `${q.lead_days} days`].filter(Boolean).join(" · ") || "—"}
                            {q.valid_until && <div className={expired ? "text-red-700" : undefined}>{expired ? "expired " : "valid till "}{date(q.valid_until)}</div>}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {work ? (
                              <span className="inline-flex items-center gap-1">
                                <ChooseQuoteButton quoteId={q.id} chosen={q.is_chosen} />
                                <QuoteButton itemId={id} suppliers={supplierList} quote={{ ...q, qty: Number(q.qty), unit_price: Number(q.unit_price), moq: q.moq != null ? Number(q.moq) : null } as QuoteRow} />
                                <DeleteQuoteButton quoteId={q.id} />
                              </span>
                            ) : q.is_chosen ? <Badge tone="green">Chosen</Badge> : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </Card>
          )}

          {/* Purchase orders */}
          <Card className="overflow-x-auto">
            <div className="border-b border-slate-100 px-4 py-3">
              <h3 className="font-semibold">Purchase orders</h3>
              <p className="text-sm text-slate-500">Each order line keeps the design it was printed from, so receiving can check the print.</p>
            </div>
            {orderLines.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-slate-500">Not ordered yet.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                  <tr><th className="px-4 py-2.5">Order</th><th className="px-3 py-2.5">Design</th><th className="px-3 py-2.5 text-right">Ordered</th><th className="px-4 py-2.5 text-right">Received</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {orderLines.map((l) => {
                    const os = SUPPLY_ORDER_STATUS[l.o.status];
                    return (
                      <tr key={l.id}>
                        <td className="px-4 py-2.5">
                          <Link href={`/supply/orders/${l.o.id}`} className="font-mono text-xs font-medium hover:underline">{l.o.po_no}</Link>
                          <div className="text-xs text-slate-500">{date(l.o.order_date)} · <Badge tone={os?.tone ?? "slate"} icon={false}>{os?.label ?? l.o.status}</Badge></div>
                        </td>
                        <td className="px-3 py-2.5">{l.packaging_version_id ? <>v{vNo.get(l.packaging_version_id)}{l.packaging_version_id !== approvedId && <span className="block text-xs text-amber-700">not the current design</span>}</> : <span className="text-slate-400">—</span>}</td>
                        <td className="tabular px-3 py-2.5 text-right">{qty(Number(l.qty))}<div className="text-xs text-slate-500">at {CURRENCY_SIGN[l.o.currency]}{Number(l.unit_price)}</div></td>
                        <td className="tabular px-4 py-2.5 text-right">{qty(Number(l.received_qty))}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="p-5">
            <h3 className="mb-3 font-semibold">Specs</h3>
            <dl className="space-y-1.5 text-sm">
              <R k="Size (L × W × H)" v={[it.length_mm, it.width_mm, it.height_mm].some((x) => x != null) ? `${[it.length_mm, it.width_mm, it.height_mm].map((x) => (x != null ? Number(x) : "—")).join(" × ")} mm` : "—"} />
              <R k="Material" v={it.material ?? "—"} />
              <R k="GSM" v={it.gsm != null ? String(it.gsm) : "—"} />
              <R k="Printing" v={it.printing ?? "—"} />
              <R k="Finish" v={it.finish ?? "—"} />
            </dl>
            {it.print_text && <div className="mt-3 border-t border-slate-100 pt-3 text-sm"><div className="mb-1 text-slate-500">Text that must be printed</div><p className="whitespace-pre-line">{it.print_text}</p></div>}
            {it.spec_notes && <div className="mt-3 border-t border-slate-100 pt-3 text-sm"><div className="mb-1 text-slate-500">Other specs</div><p className="whitespace-pre-line">{it.spec_notes}</p></div>}
          </Card>

          <Card className="p-5">
            <h3 className="mb-2 font-semibold">History</h3>
            {work && <CommentBox projectId={null} itemId={id} />}
            <ol className="mt-3 space-y-2 text-sm">
              {(events ?? []).map((e) => (
                <li key={e.id}>
                  <span className="font-medium">{PACKAGING_EVENT[e.action] ?? e.action}</span>{e.version_id && vNo.get(e.version_id) ? ` · v${vNo.get(e.version_id)}` : ""}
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

function Files({ files, links, removable, empty }: { files: FileRow[]; links: Map<string, string>; removable: boolean; empty: string }) {
  if (files.length === 0) return empty ? <p className="mt-3 text-sm text-slate-400">{empty}</p> : null;
  const pics = files.filter((f) => PICTURE.test(f.path));
  const others = files.filter((f) => !PICTURE.test(f.path));
  return (
    <div className="mt-3 space-y-3">
      {pics.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {pics.map((f) => (
            <div key={f.id} className="relative">
              <a href={links.get(f.path)} target="_blank" rel="noreferrer" className="block size-24 overflow-hidden rounded-lg border border-slate-200 bg-slate-50" title={f.file_name}>
                {/* eslint-disable-next-line @next/next/no-img-element -- private file behind the app's signed link */}
                <img src={links.get(f.path)} alt={f.file_name} className="size-full object-cover" loading="lazy" />
              </a>
              <span className="absolute left-1 top-1 rounded bg-white/90 px-1 text-[10px] font-medium text-slate-700">{PACKAGING_FILE_KIND[f.kind]}</span>
              {removable && <span className="absolute right-0.5 top-0.5 rounded bg-white/90"><RemoveFileButton fileId={f.id} name={f.file_name} /></span>}
            </div>
          ))}
        </div>
      )}
      {others.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
          {others.map((f) => {
            const pdf = /\.pdf$/i.test(f.path);
            return (
              <li key={f.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <a href={links.get(f.path)} target={pdf ? "_blank" : undefined} rel="noreferrer" className="flex min-w-0 items-center gap-2 hover:underline">
                  {pdf ? <FileText className="size-4 shrink-0 text-slate-400" /> : <Download className="size-4 shrink-0 text-slate-400" />}
                  <span className="truncate">{f.file_name}</span>
                </a>
                <span className="flex shrink-0 items-center gap-2 text-xs text-slate-500">
                  {PACKAGING_FILE_KIND[f.kind]}{f.size_bytes ? ` · ${f.size_bytes > 1048576 ? `${(f.size_bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(f.size_bytes / 1024))} KB`}` : ""}
                  {removable && <RemoveFileButton fileId={f.id} name={f.file_name} />}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function R({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between gap-3"><dt className="text-slate-500">{k}</dt><dd className="text-right font-medium">{v}</dd></div>;
}
