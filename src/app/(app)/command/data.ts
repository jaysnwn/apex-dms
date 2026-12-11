import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { CommandData, Progress } from "./data-shapes";

export type { CommandData, Point, Progress, SalesmanRow, Txn, Figures } from "./data-shapes";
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

