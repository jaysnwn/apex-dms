import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { CommandData, HeldPayment, OfficeEntry, Progress } from "./data-shapes";

export type { CommandData, Point, Progress, SalesmanRow, Txn, Figures, OfficeEntry, HeldPayment } from "./data-shapes";
export { change, motivation, pct } from "./data-shapes";

const num = (v: unknown) => Number(v ?? 0);

export async function loadCommand(from: string, to: string, salesmanId?: string): Promise<{ data?: CommandData; error?: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("command_center", { p_from: from, p_to: to, ...(salesmanId ? { p_salesman: salesmanId } : {}) });
  if (error) return { error: error.message };
  const d = data as unknown as CommandData;
  // numbers come back as JSON numbers already; make sure of it for the maths
  d.series = (d.series ?? []).map((p) => ({ d: p.d, s: num(p.s), n: num(p.n), c: num(p.c), p: num(p.p) }));
  d.salesmen = (d.salesmen ?? []).map((r) => ({ ...r, sales: num(r.sales), collections: num(r.collections), gst: num(r.gst), nongst: num(r.nongst), b2b: num(r.b2b), coll_gst: num(r.coll_gst), coll_nongst: num(r.coll_nongst) }));
  return { data: d };
}

export async function loadProgress(ids: string[], day: string): Promise<Map<string, Progress>> {
  const supabase = await createClient();
  const out = new Map<string, Progress>();
  await Promise.all(ids.map(async (id) => {
    const { data } = await supabase.rpc("salesman_progress", { p_salesman: id, p_day: day });
    if (data) out.set(id, data as unknown as Progress);
  }));
  return out;
}


// Orders and payments the office entered that count in no salesman's target.
export async function loadOfficeEntries(from: string, to: string): Promise<OfficeEntry[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("office_entries", { p_from: from, p_to: to });
  return ((data ?? []) as unknown as OfficeEntry[]).map((r) => ({ ...r, amount: num(r.amount) }));
}

// Payments of the period not yet handed in by the salesman (not verified).
export async function loadHeldPayments(from: string, to: string): Promise<HeldPayment[]> {
  const supabase = await createClient();
  const { data: rows } = await supabase
    .from("payments")
    .select("id, receipt_no, payment_date, amount, method, collected_by, retailers(shop_name)")
    .is("verified_at", null)
    .in("status", ["received", "cheque_pending"])
    .gte("payment_date", from)
    .lte("payment_date", to)
    .order("payment_date")
    .limit(200);
  const ids = [...new Set((rows ?? []).map((r) => r.collected_by as string).filter(Boolean))];
  const { data: people } = ids.length ? await supabase.from("tenant_people").select("id, full_name").in("id", ids) : { data: [] };
  const names = new Map((people ?? []).map((p) => [p.id as string, p.full_name as string]));
  return (rows ?? []).map((r) => ({
    id: r.id as string, receipt_no: r.receipt_no as string, date: r.payment_date as string, amount: num(r.amount), method: r.method as string,
    shop: (r.retailers as unknown as { shop_name: string } | null)?.shop_name ?? "",
    salesman: names.get(r.collected_by as string) ?? "Office",
  }));
}
