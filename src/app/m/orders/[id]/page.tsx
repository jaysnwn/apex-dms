import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { CheckCircle2, Circle, Pencil } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { date, dateTime, inr, qty } from "@/lib/format";
import { cn } from "@/components/ui";
import { ShareQuote } from "../../share-quote";
import { InvoiceNow } from "../../invoice-now";
import { ShareToShop } from "../../share-to-shop";
import { CancelQuote } from "./cancel-quote";
import { getCompanyName } from "@/lib/branding";

export const metadata: Metadata = { title: "Order" };

const STEPS = [
  { k: "quotation", label: "Quotation" },
  { k: "invoiced", label: "Invoice made" },
  { k: "dispatched", label: "Dispatched" },
  { k: "delivered", label: "Delivered" },
];

export default async function MyOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { user, profile } = await requireRole("salesman", "manager", "super_admin");
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: o }, { data: lines }, { data: inv }, companyName] = await Promise.all([
    supabase.from("orders").select("*, retailers(id, shop_name, mobile, billing_city, status), brands(name)").eq("id", id).maybeSingle(),
    supabase.from("order_lines").select("product_id, qty, unit_price, discount_pct, line_total").eq("order_id", id).order("line_no"),
    supabase.from("invoices").select("id, invoice_no, invoice_date, due_date, grand_total").eq("order_id", id).maybeSingle(),
    getCompanyName(),
  ]);
  if (!o) notFound();
  const r = o.retailers as unknown as { id: string; shop_name: string; mobile: string; billing_city: string | null; status: string };
  const brand = (o.brands as unknown as { name: string } | null)?.name;
  // his own quotation (or anyone's for a manager): edit it, or invoice it himself
  const canAct = o.status === "quotation" && (profile.role !== "salesman" || o.created_by === user.id || o.salesman_id === user.id);
  // Product names via the catalogue view (salesmen cannot read the products table).
  const pids = [...new Set((lines ?? []).map((l) => l.product_id as string))];
  const { data: prods } = pids.length ? await supabase.from("catalog").select("id, name, sku, unit_code").in("id", pids) : { data: [] };
  const pMap = new Map((prods ?? []).map((p) => [p.id as string, p as { name: string; sku: string; unit_code: string }]));
  const prod = (pid: string) => pMap.get(pid) ?? { name: "Product", sku: "", unit_code: "PCS" };
  const reached = STEPS.findIndex((s) => s.k === o.status);
  const text = `Order ${o.order_no} for ${r.shop_name}:\n${(lines ?? []).map((l) => `• ${prod(l.product_id).name} × ${qty(l.qty)}`).join("\n")}\nTotal ${inr(o.grand_total, { decimals: false })} incl. GST${companyName ? `\n— ${companyName}` : ""}`;

  return (
    <div className="space-y-4">
      <section className="rounded-3xl bg-surface p-5 shadow-sm ring-1 ring-slate-200/70">
        <div className="font-mono text-xs text-slate-500">{o.order_no}</div>
        <Link href={`/m/outlets/${r.id}`} className="text-xl font-bold hover:underline">{r.shop_name}</Link>
        <div className="text-sm text-slate-500">{dateTime(o.created_at)} · {o.credit_days === 0 ? "Cash" : `${o.credit_days} days credit`}</div>
        <div className="tabular mt-2 text-3xl font-bold">{inr(o.grand_total, { decimals: false })}</div>
        {o.status === "cancelled" ? (
          <p className="mt-3 rounded-xl bg-slate-100 p-3 text-sm text-slate-600">Cancelled{o.cancel_reason ? `: ${o.cancel_reason}` : ""}</p>
        ) : (
          <ol className="mt-4 space-y-2">
            {STEPS.map((s, i) => (
              <li key={s.k} className={cn("flex items-center gap-2 text-sm", i <= reached ? "font-semibold text-emerald-700" : "text-slate-400")}>
                {i <= reached ? <CheckCircle2 className="size-5" /> : <Circle className="size-5" />} {s.label}
                {s.k === "invoiced" && inv && <span className="font-mono text-xs font-normal text-slate-500">· {inv.invoice_no.split("/").pop()} · due {date(inv.due_date)}</span>}
              </li>
            ))}
          </ol>
        )}
      </section>
      <section className="rounded-2xl bg-surface shadow-sm ring-1 ring-slate-200/70">
        <ul className="divide-y divide-slate-100">
          {(lines ?? []).map((l, i) => {
            const p = prod(l.product_id);
            return (
              <li key={i} className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
                <span className="min-w-0"><span className="block font-medium">{p.name}</span><span className="tabular text-xs text-slate-500">{qty(l.qty)} {p.unit_code} × {inr(l.unit_price)}{Number(l.discount_pct) ? ` − ${Number(l.discount_pct)}%` : ""}</span></span>
                <span className="tabular font-semibold">{inr(l.line_total)}</span>
              </li>
            );
          })}
        </ul>
        {o.notes && <p className="border-t border-slate-100 px-4 py-3 text-sm text-slate-600">Note: {o.notes}</p>}
      </section>
      {canAct && (
        <section className="space-y-3 rounded-2xl bg-surface p-4 shadow-sm ring-1 ring-slate-200/70">
          <h2 className="text-sm font-semibold">Everything right? Make the invoice</h2>
          {r.status === "on_hold" || r.status === "blocked" ? (
            <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">This shop is {r.status === "on_hold" ? "on hold" : "blocked"}, so the office has to make the invoice.</p>
          ) : (
            <InvoiceNow orderId={o.id} orderNo={o.order_no} shop={r.shop_name} mobile={r.mobile} total={Number(o.grand_total)} brand={brand} />
          )}
          <div className="grid grid-cols-2 gap-2">
            <Link href={`/m/orders/${o.id}/edit`} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-surface font-semibold ring-1 ring-slate-300 active:bg-slate-50"><Pencil className="size-4" /> Edit quotation</Link>
            <CancelQuote orderId={o.id} />
          </div>
        </section>
      )}
      {inv && o.status !== "cancelled" && (
        <section className="space-y-2 rounded-2xl bg-surface p-4 shadow-sm ring-1 ring-slate-200/70">
          <h2 className="text-sm font-semibold">Invoice {inv.invoice_no.split("/").pop()} · <span className="tabular">{inr(inv.grand_total, { decimals: false })}</span></h2>
          <ShareToShop kind="invoice" id={inv.id} shop={r.shop_name} mobile={r.mobile} label={`Invoice ${inv.invoice_no}`} />
        </section>
      )}
      {o.status === "quotation" && <ShareQuote orderId={o.id} orderNo={o.order_no} mobile={r.mobile} fallbackText={text} compact />}
    </div>
  );
}
