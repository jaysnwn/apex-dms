import "server-only";
import { createClient } from "@/lib/supabase/server";

// Printer orders (every line a packaging piece) live under Packaging, the rest
// under Supply. 0075 view supply_order_kind tells them apart.
export async function printerOrderIds(): Promise<string[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("supply_order_kind").select("order_id").eq("packaging", true).limit(10000);
  return (data ?? []).map((r) => r.order_id as string);
}

export async function isPrinterOrder(orderId: string): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.from("supply_order_kind").select("packaging").eq("order_id", orderId).maybeSingle();
  return Boolean(data?.packaging);
}

// Where a purchase order's pages live: a Super Admin works on printer orders in
// Packaging; everyone else (and every import order) in Supply.
export function orderBase(printer: boolean, role: string) {
  return printer && role === "super_admin" ? "/packaging/orders" : "/supply/orders";
}
