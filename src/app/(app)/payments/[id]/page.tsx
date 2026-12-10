import Link from "next/link";
import { SuccessCheck } from "@/components/anim/success-check";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, dateTime, inr } from "@/lib/format";
import { PAYMENT_METHOD, PAYMENT_STATUS } from "@/lib/status";
import { Alert, Badge, Card, cn } from "@/components/ui";
import { DocButtons } from "@/components/doc-buttons";
import { PaymentStatusActions } from "./payment-status";
import { ChangeDateButton } from "@/components/change-date-button";
import { changePaymentDate } from "../actions";
import { ChangeSalesmanButton } from "@/components/change-salesman-button";
import { setSalesSalesman } from "../actions";
import { activeSalesmen } from "../../sales/data";

export const metadata: Metadata = { title: "Payment" };

export default async function PaymentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ new?: string }> }) {
  const { profile } = await requireRole("super_admin", "manager", "billing", "salesman");
  const { id } = await params;
  const { new: isNew } = await searchParams;
  const supabase = await createClient();
  const { data: p } = await supabase.from("payments").select("*").eq("id", id).maybeSingle();
  if (!p) notFound();
  const isMgr = profile.role === "super_admin" || profile.role === "manager";
  const [{ data: r }, { data: allocs }, { data: who }, { data: entered }, { data: salesmen }, { data: changes }] = await Promise.all([
    supabase.from("retailers").select("id, shop_name, code, mobile").eq("id", p.retailer_id).single(),
    supabase.from("payment_allocations").select("invoice_id, refund_id, amount, is_auto, invoices(invoice_no, invoice_date, due_date), retailer_refunds(refund_no, refund_date)").eq("payment_id", id),
    p.collected_by ? supabase.from("tenant_people").select("full_name, role").eq("id", p.collected_by).maybeSingle() : Promise.resolve({ data: null }),
    p.created_by ? supabase.from("tenant_people").select("full_name").eq("id", p.created_by).maybeSingle() : Promise.resolve({ data: null }),
    isMgr ? activeSalesmen() : Promise.resolve({ data: [] }),
    // salesman changes; the audit log is readable by Manager / Super Admin only
    isMgr ? supabase.from("audit_log").select("id, old_data, new_data, changed_by, changed_at").eq("record_id", id).eq("table_name", "payment_salesman").order("changed_at", { ascending: false })
      : Promise.resolve({ data: [] }),
  ]);
  const changeIds = [...new Set((changes ?? []).flatMap((c) => [c.changed_by, (c.old_data as Record<string, string | null>)?.collected_by, (c.new_data as Record<string, string | null>)?.collected_by]).filter(Boolean))] as string[];
  const { data: changePeople } = changeIds.length ? await supabase.from("tenant_people").select("id, full_name").in("id", changeIds) : { data: [] };
  const names = new Map((changePeople ?? []).map((u) => [u.id as string, u.full_name as string]));
  const nameOf = (v: string | null | undefined) => (v ? names.get(v) ?? "—" : "Office");
  // whose collection target it counts in: a salesman, or Office for anyone else
  const salesman = who?.role === "salesman" ? who.full_name : null;
  const allocated = (allocs ?? []).filter((a) => a.invoice_id).reduce((t, a) => t + Number(a.amount), 0);
  const givenBack = (allocs ?? []).filter((a) => a.refund_id).reduce((t, a) => t + Number(a.amount), 0);
  const st = PAYMENT_STATUS[p.status];
  const isOffice = ["super_admin", "manager", "billing"].includes(profile.role);

  return (
    <div className="max-w-4xl space-y-6">
      {isNew && (
        <div role="status" className="flex items-center gap-3 rounded-[var(--radius-card)] border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
          <SuccessCheck className="size-9 shrink-0 text-emerald-600" />
          <div>
            <p className="font-semibold">Payment recorded</p>
            <p className="text-sm">Share the receipt with the retailer.</p>
          </div>
        </div>
      )}
      {!p.verified_at && (p.status === "received" || p.status === "cheque_pending") && (
        <Alert tone="amber">
          Not verified yet — the salesman still has to hand this money over to the office. It counts for his incentive only after verification.
          {isOffice && <> <Link href="/payments/verify" className="font-semibold underline">Verify collections</Link></>}
        </Alert>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2"><h2 className="font-mono text-xl font-semibold">{p.receipt_no}</h2><Badge tone={st.tone}>{st.label}</Badge>{p.verified_at && <Badge tone="green">Verified</Badge>}</div>
          <p className="text-sm text-slate-500">{date(p.payment_date)} · {PAYMENT_METHOD[p.method]}{p.reference_no ? ` · ${p.reference_no}` : ""} · entered {dateTime(p.created_at)}{entered?.full_name ? ` by ${entered.full_name}` : ""} · salesman {salesman ?? "Office"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <DocButtons kind="receipt" id={id} label="Receipt" />
          {isMgr && p.verified_at && (p.status === "received" || p.status === "cheque_pending") && (
            <ChangeSalesmanButton action={setSalesSalesman} kind="payment" id={id} current={salesman ? p.collected_by : null} salesmen={salesmen ?? []}
              note="The money counts in this salesman's collection target." />
          )}
          {(profile.role === "super_admin" || profile.role === "manager") && p.status !== "cancelled" && (
            <ChangeDateButton id={id} current={p.payment_date} title="Change payment date" action={changePaymentDate}
              note="The payment stays applied to the same bills. The shop's statement, shop credit and salesman incentives follow the new date." />
          )}
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-[1fr_280px]">
        <Card className="overflow-hidden">
          <div className="border-b border-slate-100 p-5">
            <div className="text-sm text-slate-500">Received from</div>
            <Link href={`/retailers/${r?.id}`} className="text-lg font-semibold hover:underline">{r?.shop_name}</Link>
            <div className="text-sm text-slate-500">{r?.code} · {r?.mobile}</div>
          </div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-5 py-2">Applied to invoice</th><th className="px-3 py-2">Due</th><th className="px-5 py-2 text-right">Amount</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {(allocs ?? []).length === 0 && <tr><td colSpan={3} className="px-5 py-6 text-center text-slate-500">{p.status === "bounced" || p.status === "cancelled" ? "Released — invoices are due again." : "Not applied yet (advance)."}</td></tr>}
              {(allocs ?? []).map((a) => {
                if (a.refund_id) {
                  const rf = a.retailer_refunds as unknown as { refund_no: string; refund_date: string } | null;
                  return (
                    <tr key={a.refund_id}>
                      <td className="px-5 py-2.5"><span className="text-slate-600">Given back to the shop</span> <span className="font-mono text-xs">{rf?.refund_no}</span></td>
                      <td className="px-3 py-2.5 text-slate-500">{date(rf?.refund_date)}</td>
                      <td className="tabular px-5 py-2.5 text-right font-medium">{inr(a.amount)}</td>
                    </tr>
                  );
                }
                const inv = a.invoices as unknown as { invoice_no: string; invoice_date: string; due_date: string };
                return (
                  <tr key={a.invoice_id}>
                    <td className="px-5 py-2.5"><Link href={`/sales/invoices/${a.invoice_id}`} className="font-mono text-xs hover:underline">{inv?.invoice_no}</Link> {a.is_auto ? <span className="text-xs text-slate-400">auto</span> : <span className="text-xs text-violet-600">manual</span>}</td>
                    <td className="px-3 py-2.5 text-slate-500">{date(inv?.due_date)}</td>
                    <td className="tabular px-5 py-2.5 text-right font-medium">{inr(a.amount)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
        <div className="space-y-4">
          <Card className={cn("p-5", p.status === "received" ? "bg-emerald-50" : p.status === "cheque_pending" ? "bg-amber-50" : "bg-red-50")}>
            <div className="text-sm text-slate-600">Amount</div>
            <div className="tabular text-3xl font-semibold">{inr(p.amount)}</div>
            <div className="mt-2 text-sm text-slate-600">Applied {inr(allocated)}{givenBack > 0 ? ` · given back ${inr(givenBack)}` : ""}{Number(p.amount) - allocated - givenBack > 0.009 && p.status !== "bounced" && p.status !== "cancelled" ? ` · advance ${inr(Number(p.amount) - allocated - givenBack)}` : ""}</div>
            {p.bank_name && <div className="text-sm text-slate-600">Bank: {p.bank_name}{p.cheque_date ? ` · dated ${date(p.cheque_date)}` : ""}</div>}
          </Card>
          {p.notes && <Card className="p-4 text-sm text-slate-600">{p.notes}</Card>}
          {(changes ?? []).length > 0 && (
            <Card className="p-5">
              <h3 className="mb-2 font-semibold">Changes</h3>
              <ul className="space-y-3 text-sm">
                {(changes ?? []).map((c) => {
                  const o = (c.old_data ?? {}) as Record<string, string | null>;
                  const n = (c.new_data ?? {}) as Record<string, string | null>;
                  return (
                    <li key={c.id}>
                      <div className="font-medium">Salesman {nameOf(o.collected_by)} → {nameOf(n.collected_by)}</div>
                      <div className="text-xs text-slate-500">{dateTime(c.changed_at)}{c.changed_by ? ` · ${names.get(c.changed_by) ?? ""}` : ""}{n.reason ? ` · ${n.reason}` : ""}</div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
          {isOffice && <PaymentStatusActions id={id} status={p.status} canCancel={profile.role === "super_admin" || profile.role === "manager"} />}
        </div>
      </div>
    </div>
  );
}
