import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { PackageCheck, Pencil } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, dateTime, inr, qty } from "@/lib/format";
import { CURRENCY_LABEL, CURRENCY_SIGN, SHIPMENT_MODE, SHIPMENT_STATUS, SUPPLY_BILL_STATUS, SUPPLY_ORDER_STATUS } from "@/lib/status";
import { Alert, Badge, Card } from "@/components/ui";
import { LinkButton } from "@/components/chip";
import { CancelOrderButton, CloseOrderButton, MoveButton } from "../../order-actions";
import { isPrinterOrder, orderBase } from "../../order-kind";

export const metadata: Metadata = { title: "Purchase order" };

const RECEIVABLE = ["approved", "ordered", "in_production", "ready", "partly_received"];

// Shown at /supply/orders/[id] and, for printer orders, at /packaging/orders/[id]
// (section "packaging"). Each order opens in its own section.
export default async function SupplyOrderPage({ params, searchParams, section }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; received?: string }>; section?: "packaging" }) {
  const { profile } = section === "packaging" ? await requireRole("super_admin") : await requireRole("super_admin", "manager", "warehouse");
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: o } = await supabase.from("supply_orders").select("*, suppliers(id, name, country, local_name), warehouses(name, site)").eq("id", id).maybeSingle();
  if (!o) notFound();
  const base = orderBase(await isPrinterOrder(id), profile.role);
  if (base !== (section === "packaging" ? "/packaging/orders" : "/supply/orders")) {
    const qs = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === "string")).toString();
    redirect(`${base}/${id}${qs ? `?${qs}` : ""}`);
  }
  const [{ data: lines }, { data: events }, { data: receipts }, { data: people }, { data: ships }, { data: poBills }, { data: poPays }] = await Promise.all([
    supabase.from("supply_order_lines").select("*, products(name, sku, unit_code), packaging_versions(version_no, item_id)").eq("order_id", id).order("line_no"),
    supabase.from("supply_order_events").select("id, status, note, created_by, created_at").eq("order_id", id).order("created_at"),
    supabase.from("goods_receipts").select("id, grn_no, received_on, vehicle_no, transporter, goods_receipt_lines(received_qty, damaged_qty, short_qty, qc_status)").eq("order_id", id).order("created_at"),
    supabase.from("tenant_people").select("id, full_name"),
    supabase.from("shipment_lines").select("qty, shipments!inner(id, shipment_no, status, mode, eta, costs_final), supply_order_lines!inner(order_id)")
      .eq("supply_order_lines.order_id", id).neq("shipments.status", "cancelled"),
    profile.role === "warehouse" ? Promise.resolve({ data: [] }) : supabase.from("supply_bill_balances").select("bill_id, bill_no, supplier_bill_no, amount_fc, balance_fc, pay_status, status").eq("order_id", id).neq("status", "cancelled"),
    profile.role === "warehouse" ? Promise.resolve({ data: [] }) : supabase.from("supply_payment_balances").select("payment_id, payment_no, payment_date, amount_fc, unallocated_fc").eq("order_id", id).eq("status", "paid"),
  ]);
  const billedFc = (poBills ?? []).reduce((t, b) => t + Number(b.amount_fc), 0);
  const owedFc = (poBills ?? []).reduce((t, b) => t + Number(b.balance_fc), 0);
  const advanceFc = (poPays ?? []).reduce((t, p) => t + Number(p.unallocated_fc), 0);
  const shipMap = new Map<string, { id: string; no: string; status: string; mode: string; eta: string | null; final: boolean; units: number }>();
  for (const l of ships ?? []) {
    const sh = l.shipments as unknown as { id: string; shipment_no: string; status: string; mode: string; eta: string | null; costs_final: boolean };
    const cur = shipMap.get(sh.id) ?? { id: sh.id, no: sh.shipment_no, status: sh.status, mode: sh.mode, eta: sh.eta, final: sh.costs_final, units: 0 };
    cur.units += Number(l.qty);
    shipMap.set(sh.id, cur);
  }
  const s = o.suppliers as unknown as { id: string; name: string; country: string | null; local_name: string | null };
  const wh = o.warehouses as unknown as { name: string; site: string | null } | null;
  const uMap = new Map((people ?? []).map((u) => [u.id as string, u.full_name as string]));
  const st = SUPPLY_ORDER_STATUS[o.status];
  const fx = o.currency !== "INR";
  const sign = CURRENCY_SIGN[o.currency];
  const rate = fx ? Number(o.exchange_rate ?? 0) : 1;
  const isOffice = profile.role !== "warehouse";
  const isAdmin = profile.role === "super_admin";
  const sentByMe = o.submitted_by === profile.id;
  const canReceive = RECEIVABLE.includes(o.status);

  return (
    <>
      {sp.saved && <div className="mb-4"><Alert tone="green">Draft saved. Send it for approval when it is ready.</Alert></div>}
      {sp.received && <div className="mb-4"><Alert tone="green">Goods received into QC hold. Record QC on <Link href="/supply/receiving" className="font-semibold underline">Receiving &amp; QC</Link> to make them usable.</Alert></div>}

      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-mono text-lg font-semibold">{o.po_no}</h2>
            <Badge tone={st.tone}>{st.label}</Badge>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            <Link href={`/purchases/suppliers/${s.id}`} className="font-semibold text-slate-900 hover:underline">{s.name}</Link>
            {s.local_name && <> · {s.local_name}</>}
            {s.country && <> · {s.country}</>}
          </p>
          <p className="text-sm text-slate-500">
            Ordered {date(o.order_date)}{wh ? ` · received at ${wh.name}${wh.site ? ` (${wh.site})` : ""}` : ""}
            {o.expected_arrival ? ` · arrival ${date(o.expected_arrival)}` : ""}
          </p>
          {fx && (
            <p className="text-sm text-slate-500">
              {CURRENCY_LABEL[o.currency]} at ₹{Number(o.exchange_rate ?? 0)}{o.rate_date ? ` (rate of ${date(o.rate_date)}${o.rate_source ? `, ${o.rate_source}` : ""})` : ""}
              {o.approved_at ? " · frozen at approval" : ""}
            </p>
          )}
          {o.approved_by && <p className="text-sm text-slate-500">Approved by {uMap.get(o.approved_by) ?? "—"} · {dateTime(o.approved_at)}</p>}
          {o.status === "cancelled" && <p className="mt-1 text-sm text-slate-500">Cancelled {dateTime(o.cancelled_at)}: {o.cancel_reason}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {isOffice && o.status === "draft" && (
            <>
              <MoveButton orderId={o.id} action="submit" label="Send for approval" primary />
              <LinkButton href={`${base}/${o.id}/edit`} variant="secondary"><Pencil className="size-4" /> Edit</LinkButton>
            </>
          )}
          {isOffice && o.status === "pending_approval" && (sentByMe && !isAdmin ? (
            <p className="max-w-56 text-sm text-slate-500">Waiting for someone else to approve it.</p>
          ) : (
            <>
              <MoveButton orderId={o.id} action="approve" label="Approve" primary />
              <MoveButton orderId={o.id} action="reject" label="Send back" note="required" />
            </>
          ))}
          {isOffice && o.status === "approved" && <MoveButton orderId={o.id} action="ordered" label="Mark ordered" primary note="optional" />}
          {isOffice && o.status === "ordered" && <MoveButton orderId={o.id} action="in_production" label="In production" note="optional" />}
          {isOffice && ["approved", "ordered", "in_production"].includes(o.status) && <MoveButton orderId={o.id} action="ready" label="Ready to ship" note="optional" />}
          {canReceive && (
            <LinkButton href={`${base}/${o.id}/receive`} className="bg-primary text-on-fill hover:bg-primary-hover"><PackageCheck className="size-4" /> Receive goods</LinkButton>
          )}
          {isAdmin && ["approved", "ordered", "in_production", "ready"].includes(o.status) && !(receipts ?? []).length && (
            <MoveButton orderId={o.id} action="reopen" label="Reopen as draft" note="required" />
          )}
          {isOffice && o.status === "partly_received" && <CloseOrderButton orderId={o.id} />}
          {isOffice && !["cancelled", "closed", "received", "partly_received"].includes(o.status) && !(receipts ?? []).length && <CancelOrderButton orderId={o.id} />}
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Product</th><th className="px-3 py-2.5 text-right">Ordered</th><th className="px-3 py-2.5 text-right">Price</th>
                  <th className="px-3 py-2.5 text-right">Received</th><th className="hidden px-3 py-2.5 text-right md:table-cell">Damaged</th><th className="hidden px-3 py-2.5 text-right md:table-cell">Short</th><th className="px-4 py-2.5 text-right">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(lines ?? []).map((l) => {
                  const pr = l.products as unknown as { name: string; sku: string; unit_code: string };
                  const lineFc = Number(l.qty) * Number(l.unit_price);
                  return (
                    <tr key={l.id}>
                      <td className="px-4 py-2.5"><div className="font-medium">{pr.name}</div><div className="font-mono text-xs text-slate-500">{pr.sku}{l.supplier_code ? ` · supplier code ${l.supplier_code}` : ""}</div>{(() => { const pv = l.packaging_versions as unknown as { version_no: number; item_id: string } | null; return pv ? <Link href={`/packaging/items/${pv.item_id}`} className="text-xs font-medium text-fuchsia-700 hover:underline">Print design v{pv.version_no}</Link> : null; })()}</td>
                      <td className="tabular px-3 py-2.5 text-right">{qty(l.qty)} {pr.unit_code}</td>
                      <td className="tabular px-3 py-2.5 text-right">{sign}{Number(l.unit_price).toLocaleString("en-IN")}{fx && <div className="text-xs text-slate-400">{inr(Number(l.unit_price) * rate)}</div>}</td>
                      <td className="tabular px-3 py-2.5 text-right">{qty(l.received_qty)}</td>
                      <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{Number(l.damaged_qty) ? qty(l.damaged_qty) : "—"}</td>
                      <td className="tabular hidden px-3 py-2.5 text-right md:table-cell">{Number(l.short_qty) ? qty(l.short_qty) : "—"}</td>
                      <td className="tabular px-4 py-2.5 text-right font-semibold">{inr(lineFc * rate)}{fx && <div className="text-xs font-normal text-slate-400">{sign}{lineFc.toLocaleString("en-IN")}</div>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {(o.payment_terms || o.notes) && (
              <div className="space-y-1 border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
                {o.payment_terms && <p>Payment terms: {o.payment_terms}{o.advance_pct != null ? ` · advance ${Number(o.advance_pct)}%` : ""}</p>}
                {o.notes && <p>Notes: {o.notes}</p>}
              </div>
            )}
          </Card>

          {isOffice && !["draft", "pending_approval", "cancelled"].includes(o.status) && (
            <Card className="p-5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">Bills &amp; payments</h3>
                <div className="flex gap-3 text-xs font-semibold">
                  {billedFc < Number(o.total_fc) && <Link href={`/supply/money/bills/new?order=${o.id}`} className="text-fuchsia-700 hover:underline">Enter supplier&apos;s bill</Link>}
                  <Link href={`/supply/money/payments/new?order=${o.id}`} className="text-fuchsia-700 hover:underline">{(poBills ?? []).length ? "Pay" : "Pay advance"}</Link>
                </div>
              </div>
              <dl className="tabular grid grid-cols-3 gap-2 text-sm">
                <div><dt className="text-xs text-slate-500">Billed</dt><dd className="font-medium">{sign}{billedFc.toLocaleString("en-IN")} <span className="text-xs text-slate-400">of {sign}{Number(o.total_fc).toLocaleString("en-IN")}</span></dd></div>
                <div><dt className="text-xs text-slate-500">Left to pay</dt><dd className="font-medium">{sign}{owedFc.toLocaleString("en-IN")}</dd></div>
                <div><dt className="text-xs text-slate-500">Advance not used</dt><dd className="font-medium">{sign}{advanceFc.toLocaleString("en-IN")}</dd></div>
              </dl>
              {(poBills ?? []).length > 0 && (
                <ul className="mt-3 divide-y divide-slate-100 text-sm">
                  {(poBills ?? []).map((b) => (
                    <li key={b.bill_id} className="flex items-center justify-between gap-2 py-2">
                      <span><Link href={`/supply/money/bills/${b.bill_id}`} className="font-mono text-xs font-medium hover:underline">{b.bill_no}</Link>{b.supplier_bill_no && <span className="ml-1 text-xs text-slate-500">{b.supplier_bill_no}</span>}</span>
                      <span className="flex items-center gap-2"><span className="tabular">{sign}{Number(b.amount_fc).toLocaleString("en-IN")}</span><Badge tone={SUPPLY_BILL_STATUS[b.pay_status ?? "unpaid"].tone}>{SUPPLY_BILL_STATUS[b.pay_status ?? "unpaid"].label}</Badge></span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          {shipMap.size > 0 && (
            <Card className="p-5">
              <h3 className="mb-2 font-semibold">Shipments</h3>
              <ul className="divide-y divide-slate-100 text-sm">
                {[...shipMap.values()].map((x) => (
                  <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span><Link href={`/supply/shipments/${x.id}`} className="font-mono text-xs font-medium hover:underline">{x.no}</Link><span className="block text-xs text-slate-500">{SHIPMENT_MODE[x.mode]}{x.eta ? ` · ETA ${date(x.eta)}` : ""}</span></span>
                    <span className="flex items-center gap-2"><span className="tabular">{qty(x.units)} units</span><Badge tone={SHIPMENT_STATUS[x.status].tone}>{SHIPMENT_STATUS[x.status].label}</Badge>{x.final && <Badge tone="green">Costs final</Badge>}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {(receipts ?? []).length > 0 && (
            <Card className="p-5">
              <h3 className="mb-2 font-semibold">Goods receipts</h3>
              <ul className="divide-y divide-slate-100 text-sm">
                {(receipts ?? []).map((r) => {
                  const ls = (r.goods_receipt_lines as unknown as { received_qty: number; damaged_qty: number; short_qty: number; qc_status: string }[]) ?? [];
                  const got = ls.reduce((t, l) => t + Number(l.received_qty), 0);
                  const dmg = ls.reduce((t, l) => t + Number(l.damaged_qty), 0);
                  const qcLeft = ls.some((l) => l.qc_status === "pending");
                  return (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span><span className="font-mono text-xs font-medium">{r.grn_no}</span><span className="block text-xs text-slate-500">{date(r.received_on)}{r.transporter ? ` · ${r.transporter}` : ""}{r.vehicle_no ? ` · ${r.vehicle_no}` : ""}</span></span>
                      <span className="flex items-center gap-2"><span className="tabular">{qty(got)} received{dmg ? ` · ${qty(dmg)} damaged` : ""}</span><Badge tone={qcLeft ? "amber" : "green"}>{qcLeft ? "QC pending" : "QC done"}</Badge></span>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card className="overflow-hidden">
            <div className="hero-blue px-5 py-4 text-white">
              <div className="text-sm opacity-80">Order total</div>
              <div className="tabular text-2xl font-semibold">{inr(o.total_inr)}</div>
              {fx && <div className="text-sm opacity-90">{sign}{Number(o.total_fc).toLocaleString("en-IN")} × ₹{rate}</div>}
            </div>
            <dl className="tabular space-y-1.5 p-5 text-sm">
              {o.expected_ready && <R k="Production done" v={date(o.expected_ready)} />}
              {o.expected_dispatch && <R k="Dispatch" v={date(o.expected_dispatch)} />}
              {o.expected_arrival && <R k="Arrival" v={date(o.expected_arrival)} />}
              <R k="Created by" v={uMap.get(o.created_by ?? "") ?? "—"} />
            </dl>
          </Card>

          <Card className="p-5">
            <h3 className="mb-2 font-semibold">History</h3>
            <ol className="space-y-2 text-sm">
              {(events ?? []).map((e) => (
                <li key={e.id}>
                  <div className="flex items-center gap-2"><Badge tone={SUPPLY_ORDER_STATUS[e.status]?.tone ?? "slate"}>{SUPPLY_ORDER_STATUS[e.status]?.label ?? e.status}</Badge></div>
                  <div className="mt-0.5 text-xs text-slate-500">{dateTime(e.created_at)} · {uMap.get(e.created_by ?? "") ?? "—"}{e.note ? ` · ${e.note}` : ""}</div>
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
