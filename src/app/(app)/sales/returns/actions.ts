"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { ReturnableLine, ReturnCondition } from "@/lib/returns";

// Every dispatched invoice line of a shop with something left to return, oldest invoice first.
export async function returnableItems(retailerId: string): Promise<{ lines?: ReturnableLine[]; error?: string }> {
  await requireRole("super_admin", "manager", "billing");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("returnable_items", { p_retailer_id: retailerId });
  if (error) return { error: error.message };
  return { lines: (data ?? []) as unknown as ReturnableLine[] };
}

export type ReturnLineInput = { invoice_line_id: string; qty: number; condition: ReturnCondition; problem: string };

// One return: a credit note for each invoice it touches, all saved together or not
// at all. returnId makes a repeated save (double click, lost connection) harmless.
export async function recordReturn(input: { retailerId: string; lines: ReturnLineInput[]; note?: string; returnId: string }): Promise<{ ids?: string[]; error?: string }> {
  await requireRole("super_admin", "manager", "billing");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_shop_return", {
    p_retailer_id: input.retailerId,
    p_lines: input.lines.filter((l) => l.qty > 0),
    p_note: input.note?.trim() || null,
    p_return_id: input.returnId,
  });
  if (error) return { error: error.message };
  const ids = data ?? [];
  const { data: notes } = await supabase.from("credit_notes").select("invoice_id").in("id", ids);
  for (const n of notes ?? []) revalidatePath(`/sales/invoices/${n.invoice_id}`);
  for (const p of ["/sales/returns/past", "/stock", "/stock/damaged", "/payments/outstanding", `/retailers/${input.retailerId}`]) revalidatePath(p);
  return { ids };
}
