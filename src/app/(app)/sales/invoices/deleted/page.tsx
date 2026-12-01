import Link from "next/link";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, dateTime, inr } from "@/lib/format";
import { Card } from "@/components/ui";
import { EmptyState } from "@/components/empty-state";

export const metadata: Metadata = { title: "Deleted invoices" };

// Invoices deleted with delete_invoice (0043), read from the audit log: their
// numbers are gone from the series, so they are listed here for GST filing.
export default async function DeletedInvoicesPage() {
  await requireRole("super_admin", "manager");
  const supabase = await createClient();
  const { data: rows } = await supabase.from("audit_log")
    .select("id, record_id, old_data, new_data, changed_by, changed_at")
    .eq("table_name", "invoice_delete").order("changed_at", { ascending: false }).limit(500);
  const ids = [...new Set((rows ?? []).map((r) => r.changed_by).filter(Boolean))] as string[];
  const { data: people } = ids.length ? await supabase.from("tenant_people").select("id, full_name").in("id", ids) : { data: [] };
  const who = new Map((people ?? []).map((p) => [p.id as string, p.full_name as string]));

  return (
    <>
      <p className="mb-4 text-sm text-slate-500">
        Invoices deleted permanently. Their numbers are not used again; for GST, report them as cancelled in GSTR-1 (documents issued).{" "}
        <Link href="/sales/invoices" className="underline-offset-2 hover:underline">Back to invoices</Link>
      </p>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
            <tr>
              <th className="px-4 py-2.5">Invoice</th><th className="px-3 py-2.5">Shop</th>
              <th className="px-3 py-2.5 text-right">Amount</th><th className="hidden px-3 py-2.5 md:table-cell">Deleted</th>
              <th className="px-4 py-2.5">Reason</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(rows ?? []).length === 0 && <tr><td colSpan={5}><EmptyState art="receipt" title="No deleted invoices">Invoices a Super Admin deletes are listed here.</EmptyState></td></tr>}
            {(rows ?? []).map((r) => {
              const o = (r.old_data ?? {}) as { invoice_no?: string; invoice_date?: string; shop_name?: string; gstin?: string; grand_total?: number; taxable_total?: number; credit_notes?: { credit_note_no: string }[] | null };
              const n = (r.new_data ?? {}) as { reason?: string };
              return (
                <tr key={r.id}>
                  <td className="px-4 py-2.5">
                    <div className="font-mono font-medium">{o.invoice_no}</div>
                    <div className="text-xs text-slate-500">{o.invoice_date ? date(o.invoice_date) : ""}</div>
                    {(o.credit_notes ?? []).length > 0 && <div className="text-xs text-slate-500">with {(o.credit_notes ?? []).map((c) => c.credit_note_no).join(", ")}</div>}
                  </td>
                  <td className="px-3 py-2.5">
                    <div>{o.shop_name}</div>
                    {o.gstin && <div className="font-mono text-xs text-slate-500">{o.gstin}</div>}
                  </td>
                  <td className="tabular px-3 py-2.5 text-right">
                    <div>{inr(Number(o.grand_total ?? 0))}</div>
                    <div className="text-xs text-slate-500">taxable {inr(Number(o.taxable_total ?? 0))}</div>
                  </td>
                  <td className="hidden px-3 py-2.5 text-slate-600 md:table-cell">
                    <div>{dateTime(r.changed_at)}</div>
                    <div className="text-xs text-slate-500">{(r.changed_by && who.get(r.changed_by)) || ""}</div>
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">{n.reason}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}
