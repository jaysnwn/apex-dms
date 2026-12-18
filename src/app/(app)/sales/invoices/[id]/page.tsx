import Link from "next/link";
import { OrderTimeline } from "@/components/order-timeline";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { History, Pencil, Truck, Wallet } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, dateTime, inr, qty } from "@/lib/format";
import { DUE_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from "@/lib/status";
import { GST_STATES } from "@/lib/states";
import { Alert, Badge, Card, cn } from "@/components/ui";
import { DocButtons } from "@/components/doc-buttons";
import { PrintButton } from "@/components/print-button";
import { LinkButton } from "@/components/chip";
import { ChangeDateButton } from "@/components/change-date-button";
import { ChangeSalesmanButton } from "@/components/change-salesman-button";
import { setSalesSalesman } from "../../../payments/actions";
import { activeSalesmen } from "../../data";
import { changeInvoiceDate } from "../../actions";
import { TermsButton } from "./terms-button";
import { InvoiceActions } from "./invoice-actions";
import { UndoWriteOff, WriteOffButton } from "./write-off";
import { writeOffReason } from "@/lib/write-off";

export const metadata: Metadata = { title: "Invoice" };

export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ new?: string; edited?: string }> }) {
  const { profile } = await requireRole("super_admin", "manager", "billing", "salesman", "warehouse");
  const { id } = await params;
  const { new: isNew, edited: justEdited } = await searchParams;
  const supabase = await createClient();
  const { data: inv } = await supabase.from("invoices").select("*").eq("id", id).maybeSingle();
  if (!inv) notFound();

  const isMgr = profile.role === "super_admin" || profile.role === "manager";
  const [{ data: lines }, { data: bal }, { data: dispatch }, { data: allocs }, { data: cns }, { data: order }, { data: changes }, { data: writeOffs }, { data: swaps }] = await Promise.all([
    supabase.from("invoice_lines").select("id, line_no, product_name, sku, hsn_code, unit_code, qty, unit_price, price_mode, discount_pct, taxable_value, gst_rate, cgst, sgst, igst, line_total").eq("invoice_id", id).order("line_no"),
    supabase.from("invoice_balances").select("*").eq("invoice_id", id).maybeSingle(),
    supabase.from("dispatches").select("*").eq("invoice_id", id).maybeSingle(),
    supabase.from("payment_allocations").select("amount, payment_id, payments(receipt_no, payment_date, method, status)").eq("invoice_id", id),
    supabase.from("credit_notes").select("id, credit_note_no, note_date, reason, grand_total, status").eq("invoice_id", id).order("created_at"),
    // opening-balance invoices (carried over from Odoo) have no order
    inv.order_id ? supabase.from("orders").select("order_no, notes, salesman_id").eq("id", inv.order_id).maybeSingle() : Promise.resolve({ data: null }),
    // changes made after issue (date, items, terms); the audit log is readable by Manager / Super Admin only
    isMgr
      ? supabase.from("audit_log").select("id, table_name, old_data, new_data, changed_by, changed_at").in("record_id", [id, inv.order_id].filter(Boolean) as string[])
          .in("table_name", ["invoice_date", "invoice_edit", "invoice_terms", "order_salesman"]).order("changed_at", { ascending: false })
      : Promise.resolve({ data: [] }),
    supabase.from("invoice_write_offs").select("id, write_off_no, write_off_date, amount, reason, note, status, created_by, undone_by, undo_reason").eq("invoice_id", id).order("created_at"),
    // office only: others are given no rows
    supabase.from("returned_items").select("id, replacement_id, replacement_no, note_date, product_name, qty, waiting_qty, problem").eq("invoice_id", id).not("replacement_id", "is", null).order("created_at"),
  ]);
  const salesmanOf = (d: unknown) => ((d ?? {}) as Record<string, unknown>).salesman_id as string | null | undefined;
  const peopleIds = [...new Set([
    ...(changes ?? []).flatMap((c) => [c.changed_by, salesmanOf(c.old_data), salesmanOf(c.new_data)]),
    ...(writeOffs ?? []).flatMap((w) => [w.created_by, w.undone_by]),
    order?.salesman_id,
  ].filter(Boolean))] as string[];
  const salesmen = isMgr && inv.order_id ? (await activeSalesmen()).data : [];
  const { data: people } = peopleIds.length
    ? await supabase.from("tenant_people").select("id, full_name").in("id", peopleIds)
    : { data: [] };
  const who = new Map((people ?? []).map((u) => [u.id as string, u.full_name as string]));
  const edits = (changes ?? []).filter((c) => c.table_name === "invoice_edit");
  const { data: cnl } = (cns ?? []).length
    ? await supabase.from("credit_note_lines").select("invoice_line_id, qty").in("credit_note_id", (cns ?? []).map((c) => c.id))
    : { data: [] };
  const credited = new Map<string, number>();
  for (const c of cnl ?? []) credited.set(c.invoice_line_id, (credited.get(c.invoice_line_id) ?? 0) + Number(c.qty));

  const snap = inv.retailer_snapshot as Record<string, string | null>;
  const cancelled = inv.status === "cancelled";
  const isOffice = ["super_admin", "manager", "billing"].includes(profile.role);
  const dispatched = dispatch?.status === "dispatched" || dispatch?.status === "delivered";
  const hasPayments = (allocs ?? []).some((a) => ["received", "cheque_pending"].includes((a.payments as unknown as { status: string })?.status));
  const activeWriteOffs = (writeOffs ?? []).filter((w) => w.status === "active");
  const writtenOff = activeWriteOffs.reduce((t, w) => t + Number(w.amount), 0);
  const isSuper = profile.role === "super_admin";
  // nothing left to pay, but only because of a write-off: "Cleared", not "Paid"
  const cleared = !cancelled && bal?.due_status === "paid" && writtenOff > 0;
  const ds = cancelled ? DUE_STATUS.cancelled : cleared ? { ...DUE_STATUS.paid, label: "Cleared" } : DUE_STATUS[bal?.due_status ?? "not_yet_due"];
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const canCancel = !cancelled && !dispatched && !hasPayments && (cns ?? []).length === 0 &&
    (profile.role === "super_admin" || profile.role === "manager" || (profile.role === "billing" && inv.invoice_date === today));

  const steps = [
    { label: "Invoiced", done: true, when: dateTime(inv.created_at) },
    { label: "Dispatched", done: dispatched, when: dispatch?.dispatched_at ? dateTime(dispatch.dispatched_at) : undefined },
    { label: "Delivered", done: dispatch?.status === "delivered", when: dispatch?.delivered_at ? dateTime(dispatch.delivered_at) : undefined },
    { label: cleared ? "Cleared" : "Paid", done: !cancelled && Number(bal?.balance ?? 1) <= 0 },
  ];

  return (
    <div className="max-w-6xl space-y-6">
      {isNew && (
        <Alert tone="green">
          <span className="flex flex-wrap items-center justify-between gap-3">
            <span>Invoice {inv.invoice_no} created. It is now waiting for dispatch.</span>
            <PrintButton href={`/api/pdf/invoice/${id}`} label="Print invoice" primary size="sm" />
          </span>
        </Alert>
      )}
      {cancelled && <Alert>Cancelled on {dateTime(inv.cancelled_at)} — {inv.cancel_reason}</Alert>}
      {justEdited && edits[0] && (
        <Alert tone="green">
          Invoice {inv.invoice_no} saved. Total {inr((edits[0].old_data as { grand_total: number }).grand_total)} → {inr((edits[0].new_data as { grand_total: number }).grand_total)}.
          {dispatched ? " Stock was adjusted in the warehouse." : ""} Share the updated PDF with the shop.
        </Alert>
      )}

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-mono text-xl font-semibold">{inv.invoice_no}</h2>
            <Badge tone={ds.tone}>{ds.label}{bal?.due_status === "overdue" ? ` · ${bal.days_past_due} days` : ""}</Badge>
            {edits.length > 0 && <Badge tone="violet">Edited</Badge>}
          </div>
          <p className="text-sm text-slate-500">
            {date(inv.invoice_date)} · due {date(inv.due_date)} ({Number(inv.credit_days) === 0 ? "immediate" : `${inv.credit_days} days`}) · order {order?.order_no}
            {order && <> · salesman {order.salesman_id ? who.get(order.salesman_id) ?? "—" : "Office"}</>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <PrintButton href={`/api/pdf/invoice/${id}`} />
          <DocButtons kind="invoice" id={id} />
          {!cancelled && (
            <a href={`/api/pdf/delivery-note/${id}`} target="_blank" rel="noopener" className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-surface px-4 text-sm font-medium hover:bg-slate-50">
              <Truck className="size-4" /> Delivery note
            </a>
          )}
          {isOffice && !cancelled && Number(bal?.balance ?? 0) > 0 && (
            <Link href={`/payments/new?retailer=${inv.retailer_id}&invoice=${id}`} className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-on-fill hover:bg-primary-hover">
              <Wallet className="size-4" /> Record payment
            </Link>
          )}
          {isSuper && !cancelled && Number(bal?.balance ?? 0) > 0 && (
            <WriteOffButton invoiceId={id} invoiceNo={inv.invoice_no} balance={Number(bal?.balance ?? 0)} />
          )}
          {isMgr && !cancelled && !inv.is_opening && activeWriteOffs.length === 0 && (
            <LinkButton href={`/sales/invoices/${id}/edit`}><Pencil className="size-4" /> Edit invoice</LinkButton>
          )}
          {isMgr && !cancelled && (
            <ChangeDateButton id={id} current={inv.invoice_date} title="Change invoice date" action={changeInvoiceDate} dueDays={Number(inv.credit_days)}
              note="The due date moves with it. The number, items and payments stay as they are." />
          )}
          {isMgr && !cancelled && inv.order_id && order && (
            <ChangeSalesmanButton action={setSalesSalesman} kind="order" id={inv.order_id} current={order.salesman_id ?? null} salesmen={salesmen}
              note="The invoice counts in this salesman's sales target and shows in his app." />
          )}
          {isMgr && !cancelled && (
            <TermsButton invoiceId={id} invoiceDate={inv.invoice_date} creditDays={Number(inv.credit_days)} />
          )}
          {isOffice && !cancelled && (
            <InvoiceActions
              invoiceId={id}
              canCancel={canCancel}
              canCredit={activeWriteOffs.length === 0}
              dispatched={dispatched}
              lines={(lines ?? []).map((l) => ({ id: l.id, product_name: l.product_name, sku: l.sku, qty: Number(l.qty), credited: credited.get(l.id) ?? 0 }))}
            />
          )}
        </div>
      </div>

      {!cancelled && (
        <Card className="p-4">
          <OrderTimeline steps={steps} />
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-6">
          <Card className="grid gap-4 p-5 sm:grid-cols-2">
            <div>
              <div className="text-xs font-semibold text-slate-500 uppercase">Bill to</div>
              <Link href={`/retailers/${inv.retailer_id}`} className="font-semibold hover:underline">{snap.shop_name}</Link>
              <div className="text-sm text-slate-600">{snap.owner_name}</div>
              <div className="text-sm text-slate-600">{[snap.billing_address, snap.billing_city, snap.billing_pincode].filter(Boolean).join(", ")}</div>
              <div className="text-sm text-slate-600">{snap.mobile} · GSTIN {snap.gstin ?? "Unregistered"}</div>
            </div>
            <div className="text-sm">
              <div className="text-xs font-semibold text-slate-500 uppercase">Tax</div>
              <div>Place of supply: {inv.place_of_supply} {GST_STATES[inv.place_of_supply]}</div>
              <div>{inv.is_igst ? "IGST (inter-state)" : "CGST + SGST (within state)"}</div>
              {order?.notes && <div className="mt-2 rounded bg-amber-50 p-2 text-amber-900">{order.notes}</div>}
            </div>
          </Card>

          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Product</th><th className="px-3 py-2.5">HSN</th><th className="px-3 py-2.5 text-right">Qty</th>
                  <th className="px-3 py-2.5 text-right">Taxable</th><th className="px-3 py-2.5 text-right">GST</th><th className="px-4 py-2.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(lines ?? []).map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2.5"><div className="font-medium">{l.product_name}</div><div className="text-xs text-slate-500"><span className="font-mono">{l.sku}</span> · {inr(l.unit_price)} {l.price_mode === "inclusive" ? "incl." : "+"} {Number(l.gst_rate)}%{Number(l.discount_pct) > 0 ? ` · ${Number(l.discount_pct)}% off` : ""}</div>{credited.get(l.id) ? <div className="text-xs text-violet-700">{qty(credited.get(l.id))} credited</div> : null}</td>
                    <td className="px-3 py-2.5 font-mono text-xs">{l.hsn_code ?? "—"}</td>
                    <td className="tabular px-3 py-2.5 text-right">{qty(l.qty)} {l.unit_code.toLowerCase()}</td>
                    <td className="tabular px-3 py-2.5 text-right">{inr(l.taxable_value)}</td>
                    <td className="tabular px-3 py-2.5 text-right">{inr(Number(l.cgst) + Number(l.sgst) + Number(l.igst))}</td>
                    <td className="tabular px-4 py-2.5 text-right font-medium">{inr(l.line_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="overflow-hidden">
            <div className={cn("px-5 py-4 text-on-fill", cancelled ? "bg-slate-500" : Number(bal?.balance ?? 0) <= 0 ? "bg-primary" : bal?.due_status === "overdue" ? "bg-red-600" : "bg-primary")}>
              <div className="text-sm opacity-80">{cancelled ? "Cancelled" : Number(bal?.balance ?? 0) <= 0 ? "Fully paid" : "Balance due"}</div>
              <div className="tabular text-3xl font-semibold">{inr(cancelled ? 0 : Math.max(0, Number(bal?.balance ?? 0)))}</div>
              <div className="text-xs opacity-80">of {inr(inv.grand_total)}</div>
            </div>
            <dl className="tabular space-y-1.5 p-5 text-sm">
              <R k="Taxable value" v={inr(inv.taxable_total)} />
              {inv.is_igst ? <R k="IGST" v={inr(inv.igst_total)} /> : (<><R k="CGST" v={inr(inv.cgst_total)} /><R k="SGST" v={inr(inv.sgst_total)} /></>)}
              {Number(inv.round_off) !== 0 && <R k="Round off" v={inr(inv.round_off)} />}
              <R k="Invoice total" v={inr(inv.grand_total)} strong />
              {Number(bal?.credited ?? 0) > 0 && <R k="Returns" v={`− ${inr(bal?.credited)}`} />}
              {Number(bal?.paid ?? 0) > 0 && <R k="Paid" v={`− ${inr(bal?.paid)}`} />}
              {writtenOff > 0 && <R k="Written off" v={`− ${inr(writtenOff)}`} />}
              {Number(bal?.cheque_pending ?? 0) > 0 && <R k="Cheques not cleared" v={inr(bal?.cheque_pending)} />}
            </dl>
          </Card>

          <Card className="p-5">
            <h3 className="mb-2 font-semibold">Payments</h3>
            {(allocs ?? []).length === 0 ? <p className="text-sm text-slate-500">None yet.</p> : (
              <ul className="space-y-2 text-sm">
                {(allocs ?? []).map((a) => {
                  const p = a.payments as unknown as { receipt_no: string; payment_date: string; method: string; status: string };
                  const st = PAYMENT_STATUS[p.status];
                  return (
                    <li key={a.payment_id} className="flex items-center justify-between gap-2">
                      <Link href={`/payments/${a.payment_id}`} className="min-w-0 hover:underline">
                        <span className="font-mono text-xs">{p.receipt_no}</span>
                        <span className="block text-xs text-slate-500">{date(p.payment_date)} · {PAYMENT_METHOD[p.method]}</span>
                      </Link>
                      <span className="text-right"><span className="tabular font-medium">{inr(a.amount)}</span><br /><Badge tone={st.tone}>{st.label}</Badge></span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {(writeOffs ?? []).length > 0 && (
            <Card className="p-5">
              <h3 className="mb-2 font-semibold">Written off</h3>
              <ul className="space-y-3 text-sm">
                {(writeOffs ?? []).map((w) => {
                  const undone = w.status !== "active";
                  return (
                    <li key={w.id} className={cn(undone && "opacity-60")}>
                      <div className="flex justify-between gap-2">
                        <span className="font-mono text-xs">{w.write_off_no}</span>
                        <span className={cn("tabular font-medium", undone ? "text-slate-500 line-through" : "text-amber-800")}>− {inr(w.amount)}</span>
                      </div>
                      <div className="text-xs text-slate-500">
                        {date(w.write_off_date)} · {writeOffReason(w.reason)}{w.note ? ` · ${w.note}` : ""}{w.created_by && who.get(w.created_by) ? ` · ${who.get(w.created_by)}` : ""}
                      </div>
                      {undone ? (
                        <div className="text-xs text-slate-500">Undone{w.undone_by && who.get(w.undone_by) ? ` by ${who.get(w.undone_by)}` : ""}: {w.undo_reason}</div>
                      ) : isSuper && !cancelled ? (
                        <div className="mt-1"><UndoWriteOff id={w.id} invoiceId={id} label={inr(w.amount)} /></div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {activeWriteOffs.length > 0 && !cancelled && (
                <p className="mt-3 text-xs text-slate-500">To return items or edit this invoice, undo the write-off first.</p>
              )}
            </Card>
          )}

          {(cns ?? []).length > 0 && (
            <Card className="p-5">
              <h3 className="mb-2 font-semibold">Returns</h3>
              <ul className="space-y-3 text-sm">
                {(cns ?? []).map((c) => (
                  <li key={c.id}>
                    <div className="flex justify-between">{isOffice ? <Link href={`/sales/returns/${c.id}`} className="font-mono text-xs hover:underline">{c.credit_note_no}</Link> : <span className="font-mono text-xs">{c.credit_note_no}</span>}<span className="tabular font-medium text-violet-700">− {inr(c.grand_total)}</span></div>
                    <div className="text-xs text-slate-500">{date(c.note_date)} · {c.reason}</div>
                    <div className="mt-1"><DocButtons kind="credit-note" id={c.id} size="sm" /></div>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {(swaps ?? []).length > 0 && (
            <Card className="p-5">
              <h3 className="mb-2 font-semibold">Replacements</h3>
              <ul className="space-y-3 text-sm">
                {(swaps ?? []).map((s) => (
                  <li key={s.id}>
                    <div className="flex justify-between gap-3"><Link href={`/sales/returns/${s.replacement_id}`} className="font-mono text-xs hover:underline">{s.replacement_no}</Link>{Number(s.waiting_qty) > 0 && <Badge tone="amber">{qty(s.waiting_qty)} pending</Badge>}</div>
                    <div className="text-xs text-slate-500">{date(s.note_date)} · {qty(s.qty)} {s.product_name}{s.problem ? ` · ${s.problem}` : ""}</div>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {(changes ?? []).length > 0 && (
            <Card className="p-5">
              <h3 className="mb-2 flex items-center gap-1.5 font-semibold"><History className="size-4 text-slate-500" /> Changes</h3>
              <ul className="space-y-3 text-sm">
                {(changes ?? []).map((c) => {
                  const o = (c.old_data ?? {}) as Record<string, unknown>;
                  const n = (c.new_data ?? {}) as Record<string, unknown>;
                  const what = c.table_name === "invoice_date"
                    ? `Date ${date(o.invoice_date as string)} → ${date(n.invoice_date as string)}`
                    : c.table_name === "invoice_terms"
                      ? `Credit ${o.credit_days} → ${n.credit_days} days`
                      : c.table_name === "order_salesman"
                        ? `Salesman ${o.salesman_id ? who.get(o.salesman_id as string) ?? "—" : "Office"} → ${n.salesman_id ? who.get(n.salesman_id as string) ?? "—" : "Office"}`
                      : `Items edited · ${inr(o.grand_total as number)} → ${inr(n.grand_total as number)}`;
                  return (
                    <li key={c.id}>
                      <div className="font-medium">{what}</div>
                      <div className="text-xs text-slate-500">{dateTime(c.changed_at)}{c.changed_by && who.get(c.changed_by) ? ` · ${who.get(c.changed_by)}` : ""}{n.reason ? ` · ${n.reason as string}` : ""}</div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}

          {dispatch && (
            <Card className="p-5 text-sm">
              <h3 className="mb-2 font-semibold">Dispatch</h3>
              <div>{dispatch.dispatch_no}{dispatch.vehicle_no ? ` · ${dispatch.vehicle_no}` : ""}</div>
              {dispatch.delivery_remarks && <div className="text-slate-500">{dispatch.delivery_remarks}</div>}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function R({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between", strong && "border-t border-slate-100 pt-1.5 font-semibold")}>
      <dt className={strong ? "" : "text-slate-500"}>{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}
