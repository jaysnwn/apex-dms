import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { OrderBuilder, type OrderLine } from "../../../order-builder";
import { orderOptions } from "../../../data";
import { isPrinterOrder, orderBase } from "../../../order-kind";

export const metadata: Metadata = { title: "Edit purchase order" };

export default async function EditSupplyOrderPage({ params, section }: { params: Promise<{ id: string }>; section?: "packaging" }) {
  const { profile } = section === "packaging" ? await requireRole("super_admin") : await requireRole("super_admin", "manager");
  const { id } = await params;
  const supabase = await createClient();
  const { data: o } = await supabase.from("supply_orders").select("*").eq("id", id).maybeSingle();
  if (!o) notFound();
  const printer = await isPrinterOrder(id);
  const base = orderBase(printer, profile.role);
  if (o.status !== "draft") redirect(`${base}/${id}`);
  if (base !== (section === "packaging" ? "/packaging/orders" : "/supply/orders")) redirect(`${base}/${id}/edit`);
  const [options, { data: lines }] = await Promise.all([
    orderOptions(),
    supabase.from("supply_order_lines").select("qty, unit_price, supplier_code, products(id, name, sku, unit_code, item_type, purchase_cost)").eq("order_id", id).order("line_no"),
  ]);
  const initialLines: OrderLine[] = (lines ?? []).map((l) => {
    const p = l.products as unknown as { id: string; name: string; sku: string; unit_code: string; item_type: string | null; purchase_cost: number };
    return { product: { ...p, purchase_cost: Number(p.purchase_cost) }, qty: Number(l.qty), price: Number(l.unit_price), supplierCode: l.supplier_code ?? "" };
  });
  return (
    <OrderBuilder
      {...options}
      kind={printer && profile.role === "super_admin" ? "packaging" : "import"}
      initial={{
        orderId: o.id,
        supplierId: o.supplier_id,
        currency: o.currency as "CNY" | "USD" | "INR",
        exchangeRate: o.exchange_rate != null ? Number(o.exchange_rate) : null,
        rateDate: o.rate_date,
        rateSource: o.rate_source ?? "",
        warehouseId: o.warehouse_id,
        orderDate: o.order_date,
        expectedReady: o.expected_ready,
        expectedDispatch: o.expected_dispatch,
        expectedArrival: o.expected_arrival,
        paymentTerms: o.payment_terms ?? "",
        advancePct: o.advance_pct != null ? Number(o.advance_pct) : null,
        notes: o.notes ?? "",
        lines: initialLines,
      }}
    />
  );
}
