import "server-only";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/reports";

// Money and stock for the Command Center: what came in and went out in the
// period, and what is owed and held today. Read with the person's own access.

export type BusinessCommand = Awaited<ReturnType<typeof loadBusinessCommand>>;

export async function loadBusinessCommand(from: string, to: string, today: string, supplyChain: boolean) {
  const supabase = await createClient();
  const n = (v: unknown) => Number(v ?? 0);

  const [invoices, lines, costs, pays, expenses, purchases, supPays, supplyPays, balances, purchaseBal, supplyBills, valuation, lowStock] = await Promise.all([
    fetchAll<{ id: string; grand_total: number }>(() => supabase.from("invoices").select("id, grand_total").eq("status", "issued").eq("is_opening", false).gte("invoice_date", from).lte("invoice_date", to).order("id")),
    fetchAll<{ line_id: string; invoice_id: string; taxable_value: number }>(() => supabase.from("sales_register").select("line_id, invoice_id, taxable_value").gte("invoice_date", from).lte("invoice_date", to).order("line_id")),
    fetchAll<{ line_id: string; cost: number | null }>(() => supabase.from("sales_costs").select("line_id, cost").order("line_id")),
    fetchAll<{ amount: number }>(() => supabase.from("payments").select("amount").in("status", ["received", "cheque_pending"]).gte("payment_date", from).lte("payment_date", to).order("id")),
    fetchAll<{ amount: number; approved_amount: number | null; status: string; expense_categories: { in_product_cost: boolean } | null }>(() => supabase.from("expenses").select("amount, approved_amount, status, expense_categories(in_product_cost)").in("status", ["submitted", "approved"]).gte("expense_date", from).lte("expense_date", to).order("id")),
    fetchAll<{ grand_total: number }>(() => supabase.from("purchases").select("grand_total").eq("status", "received").gte("received_date", from).lte("received_date", to).order("id")),
    fetchAll<{ amount: number }>(() => supabase.from("supplier_payments").select("amount").eq("status", "paid").gte("payment_date", from).lte("payment_date", to).order("id")),
    supplyChain
      ? fetchAll<{ amount_inr: number }>(() => supabase.from("supply_payments").select("amount_inr").eq("status", "paid").gte("payment_date", from).lte("payment_date", to).order("id"))
      : Promise.resolve([] as { amount_inr: number }[]),
    fetchAll<{ retailer_id: string; shop_name: string; outstanding: number; overdue: number; not_yet_due: number; due_today: number; overdue_0_15: number; overdue_16_30: number; overdue_31_45: number; overdue_45_plus: number }>(
      () => supabase.from("retailer_balances").select("retailer_id, shop_name, outstanding, overdue, not_yet_due, due_today, overdue_0_15, overdue_16_30, overdue_31_45, overdue_45_plus").gt("outstanding", 0).order("retailer_id")),
    fetchAll<{ balance: number; due_date: string | null }>(() => supabase.from("purchase_balances").select("balance, due_date").gt("balance", 0).order("purchase_id")),
    supplyChain
      ? fetchAll<{ balance_inr: number; due_date: string; status: string }>(() => supabase.from("supply_bill_balances").select("balance_inr, due_date, status").eq("status", "open").gt("balance_fc", 0).order("bill_id"))
      : Promise.resolve([] as { balance_inr: number; due_date: string; status: string }[]),
    fetchAll<{ brand_name: string; on_hand: number; stock_value: number }>(() => supabase.from("inventory_valuation").select("brand_name, on_hand, stock_value").order("product_id")),
    fetchAll<{ product_id: string; is_out: boolean }>(() => supabase.from("product_stock").select("product_id, is_out").eq("is_low", true).order("product_id")),
  ]);

  const sales = invoices.reduce((t, i) => t + n(i.grand_total), 0);
  const costMap = new Map(costs.map((c) => [c.line_id, c.cost]));
  let taxable = 0, costed = 0, cost = 0;
  for (const l of lines) {
    taxable += n(l.taxable_value);
    const c = costMap.get(l.line_id);
    if (c != null) { costed += n(l.taxable_value); cost += n(c); }
  }
  const collections = pays.reduce((t, p) => t + n(p.amount), 0);
  const amountOf = (e: (typeof expenses)[number]) => n(e.status === "approved" ? e.approved_amount ?? e.amount : e.amount);
  // Packing labour and freight between warehouses are already inside the cost of
  // the products sold, so they are not counted again as expenses.
  const inCost = expenses.filter((e) => e.expense_categories?.in_product_cost).reduce((t, e) => t + amountOf(e), 0);
  const spent = expenses.reduce((t, e) => t + amountOf(e), 0) - inCost;
  const paidSuppliers = supPays.reduce((t, p) => t + n(p.amount), 0) + supplyPays.reduce((t, p) => t + n(p.amount_inr), 0);

  const brands = new Map<string, { units: number; value: number }>();
  for (const v of valuation) {
    const b = brands.get(v.brand_name) ?? { units: 0, value: 0 };
    b.units += Math.max(0, n(v.on_hand)); b.value += Math.max(0, n(v.stock_value));
    brands.set(v.brand_name, b);
  }

  return {
    period: {
      sales, invoices: invoices.length,
      grossProfit: costed - cost, margin: costed > 0 ? (costed - cost) / costed : null, uncosted: taxable - costed,
      collections, payments: pays.length,
      expenses: spent, expensesInCost: inCost, purchases: purchases.reduce((t, p) => t + n(p.grand_total), 0), paidSuppliers,
      net: collections - spent - inCost - paidSuppliers,
    },
    receivables: {
      outstanding: balances.reduce((t, b) => t + n(b.outstanding), 0),
      overdue: balances.reduce((t, b) => t + n(b.overdue), 0),
      ageing: [
        { label: "Not yet due", value: balances.reduce((t, b) => t + n(b.not_yet_due) + n(b.due_today), 0) },
        { label: "1–15 days late", value: balances.reduce((t, b) => t + n(b.overdue_0_15), 0) },
        { label: "16–30 days late", value: balances.reduce((t, b) => t + n(b.overdue_16_30), 0) },
        { label: "31–45 days late", value: balances.reduce((t, b) => t + n(b.overdue_31_45), 0) },
        { label: "More than 45 days", value: balances.reduce((t, b) => t + n(b.overdue_45_plus), 0) },
      ],
      top: [...balances].sort((a, b) => n(b.overdue) - n(a.overdue) || n(b.outstanding) - n(a.outstanding)).slice(0, 6)
        .map((b) => ({ id: b.retailer_id, name: b.shop_name, outstanding: n(b.outstanding), overdue: n(b.overdue) })),
      customers: balances.length,
    },
    payables: {
      purchases: purchaseBal.reduce((t, b) => t + n(b.balance), 0),
      purchasesOverdue: purchaseBal.filter((b) => b.due_date && b.due_date < today).reduce((t, b) => t + n(b.balance), 0),
      supply: supplyBills.reduce((t, b) => t + n(b.balance_inr), 0),
      supplyOverdue: supplyBills.filter((b) => b.due_date < today).reduce((t, b) => t + n(b.balance_inr), 0),
    },
    stock: {
      value: [...brands.values()].reduce((t, b) => t + b.value, 0),
      units: [...brands.values()].reduce((t, b) => t + b.units, 0),
      brands: [...brands.entries()].map(([name, b]) => ({ name, ...b })).sort((a, b) => b.value - a.value),
      low: lowStock.length, out: lowStock.filter((p) => p.is_out).length,
    },
  };
}
