"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast as notify } from "sonner";
import { Badge, Button, Card } from "@/components/ui";
import { EmptyState } from "@/components/empty-state";
import { SalesmanField } from "@/components/salesman-field";
import { OFFICE, type SalesmanOption } from "@/lib/salesman";
import { date, inr } from "@/lib/format";
import { setSalesSalesman } from "../actions";

export type OfficeEntry = {
  kind: "order" | "payment";
  id: string;
  doc_no: string;
  doc_date: string;
  retailer_id: string;
  shop_name: string;
  city: string | null;
  amount: number;
  status: string;
  entered_by: string | null;
  suggested: string | null;
};

const REASON = "Entered by the office for the salesman";

export function OfficeEntriesTable({ rows, salesmen, canAssign }: { rows: OfficeEntry[]; salesmen: SalesmanOption[]; canAssign: boolean }) {
  return (
    <Card className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
          <tr>
            <th className="px-4 py-2.5">Document</th>
            <th className="px-3 py-2.5">Retailer</th>
            <th className="hidden px-3 py-2.5 md:table-cell">Entered by</th>
            <th className="px-3 py-2.5 text-right">Amount</th>
            <th className="px-4 py-2.5">{canAssign ? "Put in the target of" : "Shop's salesman"}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 && <tr><td colSpan={5}><EmptyState art="check" title="Nothing to assign">Every order and payment in this period counts for a salesman.</EmptyState></td></tr>}
          {rows.map((r) => <Row key={`${r.kind}-${r.id}`} r={r} salesmen={salesmen} canAssign={canAssign} />)}
        </tbody>
      </table>
    </Card>
  );
}

function Row({ r, salesmen, canAssign }: { r: OfficeEntry; salesmen: SalesmanOption[]; canAssign: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(r.suggested ?? (salesmen[0]?.id ?? OFFICE));
  const [pending, start] = useTransition();
  const href = r.kind === "payment" ? `/payments/${r.id}` : `/sales/orders/${r.id}`;
  return (
    <tr className="hover:bg-slate-50">
      <td className="px-4 py-2.5">
        <Link href={href} className="font-mono text-xs font-medium hover:underline">{r.doc_no}</Link>
        <div className="text-xs text-slate-500">{date(r.doc_date)} · <Badge tone={r.kind === "payment" ? "green" : "violet"}>{r.kind === "payment" ? "Payment" : r.status === "quotation" ? "Quotation" : "Invoice"}</Badge></div>
      </td>
      <td className="px-3 py-2.5">{r.shop_name}{r.city && <div className="text-xs text-slate-500">{r.city}</div>}</td>
      <td className="hidden px-3 py-2.5 text-slate-600 md:table-cell">{r.entered_by ?? "—"}</td>
      <td className="tabular px-3 py-2.5 text-right font-semibold">{inr(r.amount)}</td>
      <td className="px-4 py-2.5">
        {canAssign ? (
          <div className="flex items-center gap-2">
            <SalesmanField id={`oe-${r.id}`} value={value} onChange={setValue} salesmen={salesmen} canChoose className="h-8 w-auto min-w-36 text-[13px]" />
            <Button size="sm" disabled={pending || value === OFFICE} onClick={() => start(async () => {
              const res = await setSalesSalesman(r.kind, r.id, value, REASON);
              if (res.error) { notify.error(res.error); return; }
              notify.success(`${r.doc_no} now counts for ${salesmen.find((s) => s.id === value)?.name ?? "the salesman"}`);
              router.refresh();
            })}>{pending ? "Saving…" : "Save"}</Button>
          </div>
        ) : (
          <span className="text-slate-600">{r.suggested ? salesmen.find((s) => s.id === r.suggested)?.name ?? "—" : "—"}</span>
        )}
      </td>
    </tr>
  );
}
