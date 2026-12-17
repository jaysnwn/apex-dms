import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database";

type Sb = SupabaseClient<Database>;

// Who a stock movement was with: the shop for a sale, a cancelled sale or a sales
// return or replacement; the supplier for a purchase or a purchase return. Read with the
// caller's own permissions, so a role that cannot see the document gets no name.
export type MovementParty = {
  name: string;
  href: string; // the shop's or supplier's page
  docHref?: string; // the invoice, for a sale; the return, for a credit note or replacement
};

type Ref = { reference_type: string | null; reference_id: string | null };

export const partyKey = (m: Ref) => `${m.reference_type}:${m.reference_id}`;

const ids = (rows: Ref[], type: string) => [...new Set(rows.filter((m) => m.reference_type === type && m.reference_id).map((m) => m.reference_id as string))];

export async function movementParties(supabase: Sb, rows: Ref[]): Promise<Map<string, MovementParty>> {
  const dispatchIds = ids(rows, "dispatch");
  const creditIds = ids(rows, "credit_note");
  const purchaseIds = ids(rows, "purchase");
  const returnIds = ids(rows, "purchase_return");
  const swapIds = ids(rows, "replacement");
  const none = Promise.resolve({ data: null });

  const [dsp, cn, pur, pret, rep] = await Promise.all([
    dispatchIds.length ? supabase.from("dispatches").select("id, invoice_id, invoices(retailer_id, retailers(shop_name))").in("id", dispatchIds) : none,
    creditIds.length ? supabase.from("credit_notes").select("id, retailer_id, retailers(shop_name)").in("id", creditIds) : none,
    purchaseIds.length ? supabase.from("purchases").select("id, supplier_id, suppliers(name)").in("id", purchaseIds) : none,
    returnIds.length ? supabase.from("purchase_returns").select("id, supplier_id, suppliers(name)").in("id", returnIds) : none,
    swapIds.length ? supabase.from("replacements").select("id, retailer_id, retailers(shop_name)").in("id", swapIds) : none,
  ]);

  const out = new Map<string, MovementParty>();
  for (const d of dsp.data ?? []) {
    const inv = d.invoices;
    const shop = inv?.retailers?.shop_name;
    if (inv && shop) out.set(`dispatch:${d.id}`, { name: shop, href: `/retailers/${inv.retailer_id}`, docHref: `/sales/invoices/${d.invoice_id}` });
  }
  for (const c of cn.data ?? []) {
    if (c.retailers?.shop_name) out.set(`credit_note:${c.id}`, { name: c.retailers.shop_name, href: `/retailers/${c.retailer_id}`, docHref: `/sales/returns/${c.id}` });
  }
  for (const r of rep.data ?? []) {
    if (r.retailers?.shop_name) out.set(`replacement:${r.id}`, { name: r.retailers.shop_name, href: `/retailers/${r.retailer_id}`, docHref: `/sales/returns/${r.id}` });
  }
  for (const p of pur.data ?? []) {
    if (p.suppliers?.name) out.set(`purchase:${p.id}`, { name: p.suppliers.name, href: `/purchases/suppliers/${p.supplier_id}` });
  }
  for (const r of pret.data ?? []) {
    if (r.suppliers?.name) out.set(`purchase_return:${r.id}`, { name: r.suppliers.name, href: `/purchases/suppliers/${r.supplier_id}` });
  }
  return out;
}
