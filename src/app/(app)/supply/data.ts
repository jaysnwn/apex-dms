import "server-only";

import { createClient } from "@/lib/supabase/server";

export type OrderSupplier = { id: string; name: string; currency: string | null; country: string | null; lead_days: number };
export type OrderWarehouse = { id: string; name: string; site: string | null; purpose: string | null };

// What the purchase order form needs: suppliers, where goods are received, last rates.
export async function orderOptions() {
  const supabase = await createClient();
  const [{ data: suppliers }, { data: warehouses }, { data: rates }] = await Promise.all([
    supabase.from("suppliers").select("id, name, currency, country, lead_days").eq("is_active", true).order("name"),
    supabase.from("warehouses").select("id, name, site, purpose").eq("is_active", true).in("purpose", ["qc_hold", "receiving"]).order("name"),
    supabase.from("exchange_rates").select("currency, rate, rate_date, source").order("rate_date", { ascending: false }).limit(20),
  ]);
  const lastRate: Record<string, { rate: number; date: string; source: string | null }> = {};
  for (const r of rates ?? []) {
    if (!lastRate[r.currency]) lastRate[r.currency] = { rate: Number(r.rate), date: r.rate_date, source: r.source };
  }
  return {
    suppliers: (suppliers ?? []).map((s) => ({ ...s, lead_days: Number(s.lead_days) })) as OrderSupplier[],
    warehouses: (warehouses ?? []) as OrderWarehouse[],
    lastRate,
  };
}

// Warehouses accepted units can go to after QC: saleable or packing / production.
export async function qcTargets() {
  const supabase = await createClient();
  const { data } = await supabase.from("warehouses").select("id, name, site, purpose").eq("is_active", true)
    .or("purpose.is.null,purpose.eq.production").order("name");
  return (data ?? []) as OrderWarehouse[];
}
