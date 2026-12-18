"use server";

import { revalidatePath } from "next/cache";
import { allRows } from "@/lib/all-rows";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { ReturnableLine, ReturnCondition, ReturnGive } from "@/lib/returns";

// Every dispatched invoice line of a shop with something left to return, oldest invoice
// first, and how many of each product are free in stock (for a replacement).
export async function returnableItems(retailerId: string): Promise<{ lines?: ReturnableLine[]; stock?: Record<string, number>; error?: string }> {
  await requireRole("super_admin", "manager", "billing");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("returnable_items", { p_retailer_id: retailerId });
  if (error) return { error: error.message };
  const lines = (data ?? []) as unknown as ReturnableLine[];
  const ids = [...new Set(lines.map((l) => l.product_id))];
  const { data: free } = ids.length ? await allRows(() => supabase.from("product_stock").select("product_id, available").in("product_id", ids).order("product_id")) : { data: [] };
  return { lines, stock: Object.fromEntries(free.map((f) => [f.product_id as string, Number(f.available)])) };
}

export type ReturnLineInput = { invoice_line_id: string; qty: number; condition: ReturnCondition; problem: string; give: ReturnGive };

// One return: a credit note for each invoice it touches and a slip for what is
// replaced, all saved together or not at all. returnId makes a repeated save (double click, lost connection) harmless.
export async function recordReturn(input: { retailerId: string; lines: ReturnLineInput[]; note?: string; returnId: string }): Promise<{ ids?: string[]; error?: string }> {
  await requireRole("super_admin", "manager", "billing");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_return", {
    p_retailer_id: input.retailerId,
    p_lines: input.lines.filter((l) => l.qty > 0),
    p_note: input.note?.trim() || null,
    p_return_id: input.returnId,
  });
  if (error) return { error: error.message };
  const made = data as { credit_notes: string[]; replacements: string[] } | null;
  const ids = [...(made?.credit_notes ?? []), ...(made?.replacements ?? [])];
  await refreshReturn(ids);
  return { ids };
}

// The pages that show a return. ids: its credit notes and replacements.
async function refreshReturn(ids: string[]) {
  const supabase = await createClient();
  const list = ids.join(",");
  const { data: rows } = ids.length
    ? await supabase.from("returned_items").select("invoice_id, retailer_id").or(`credit_note_id.in.(${list}),replacement_id.in.(${list})`)
    : { data: [] };
  for (const r of rows ?? []) {
    revalidatePath(`/sales/invoices/${r.invoice_id}`);
    revalidatePath(`/retailers/${r.retailer_id}`);
  }
  revalidatePath("/sales", "layout"); // the count on the Returns tab
  for (const p of ["/stock", "/stock/damaged", "/payments/outstanding"]) revalidatePath(p);
}

// Stock has come: hand over what was waiting.
export async function giveReplacement(replacementId: string): Promise<{ given?: number; error?: string }> {
  await requireRole("super_admin", "manager", "billing");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("give_replacement", { p_replacement_id: replacementId });
  if (error) return { error: error.message };
  await refreshReturn([replacementId]);
  return { given: Number(data) };
}

// No stock coming: a credit note for the waiting units of one item instead.
export async function creditReplacement(replacementId: string, lineId: string): Promise<{ id?: string; error?: string }> {
  await requireRole("super_admin", "manager", "billing");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("credit_replacement", { p_line_id: lineId });
  if (error) return { error: error.message };
  await refreshReturn([replacementId]);
  return { id: data };
}
