import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PaymentForm, type OpenBill } from "../../payment-form";
import { billableOrders, lastRates, moneySuppliers } from "../../../data";

export const metadata: Metadata = { title: "New supplier payment" };

export default async function NewSupplyPaymentPage({ searchParams }: { searchParams: Promise<{ supplier?: string; bill?: string; order?: string }> }) {
  await requireRole("super_admin", "manager");
  const sp = await searchParams;
  const supabase = await createClient();
  const [suppliers, orders, lastRate, { data: bills }] = await Promise.all([
    moneySuppliers(), billableOrders(), lastRates(),
    supabase.from("supply_bill_balances").select("bill_id, bill_no, supplier_id, currency, exchange_rate, balance_fc, due_date, supplier_bill_no, order_id")
      .eq("status", "open").gt("balance_fc", 0).order("due_date"),
  ]);
  const open: OpenBill[] = (bills ?? []).map((b) => ({
    id: b.bill_id, billNo: b.bill_no, supplierId: b.supplier_id, currency: b.currency, rate: Number(b.exchange_rate),
    balanceFc: Number(b.balance_fc), dueDate: b.due_date, supplierBillNo: b.supplier_bill_no, orderId: b.order_id,
  }));
  return (
    <PaymentForm suppliers={suppliers} bills={open} orders={orders} lastRate={lastRate}
      initial={{ supplierId: sp.supplier ?? null, billId: sp.bill ?? null, orderId: sp.order ?? null }} />
  );
}
