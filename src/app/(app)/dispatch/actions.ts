"use server";

import { revalidatePath } from "next/cache";
import { isTenantPath } from "@/lib/tenant-shared";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { flushPushLater } from "@/lib/push";

export async function dispatchInvoice(invoiceId: string, warehouseId: string, vehicle: string, remarks: string) {
  await requireRole("super_admin", "manager", "warehouse");
  const supabase = await createClient();
  const { error } = await supabase.rpc("dispatch_invoice", {
    p_invoice_id: invoiceId,
    p_warehouse_id: warehouseId,
    p_vehicle: vehicle || null,
    p_remarks: remarks || null,
  });
  if (error) return { error: error.message };
  await flushPushLater();
  revalidatePath("/dispatch");
  revalidatePath("/stock");
  return { ok: true };
}

export async function confirmDelivery(dispatchId: string, remarks: string, proofPath: string | null) {
  const { tenant } = await requireRole("super_admin", "manager", "warehouse", "salesman");
  if (!isTenantPath(tenant.id, proofPath)) return { error: "Upload the photo again." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("confirm_delivery", { p_dispatch_id: dispatchId, p_remarks: remarks || null, p_proof_path: proofPath });
  if (error) return { error: error.message };
  await flushPushLater();
  revalidatePath("/dispatch");
  return { ok: true };
}

// Several invoices at once: each one is dispatched on its own (full order, its own
// warehouse), so one that fails does not stop the rest. Says which failed and why.
export async function dispatchMany(items: { invoiceId: string; warehouseId: string }[], vehicle: string, remarks: string) {
  await requireRole("super_admin", "manager", "warehouse");
  if (!items.length || items.length > 200) return { error: "Choose between 1 and 200 invoices." };
  const supabase = await createClient();
  let done = 0;
  const failed: { invoiceId: string; error: string }[] = [];
  for (const it of items) {
    const { error } = await supabase.rpc("dispatch_invoice", {
      p_invoice_id: it.invoiceId,
      p_warehouse_id: it.warehouseId,
      p_vehicle: vehicle || null,
      p_remarks: remarks || null,
    });
    if (error) failed.push({ invoiceId: it.invoiceId, error: error.message });
    else done++;
  }
  if (done) await flushPushLater();
  revalidatePath("/dispatch");
  revalidatePath("/stock");
  return { done, failed };
}

export async function deliverMany(dispatchIds: string[], remarks: string) {
  await requireRole("super_admin", "manager", "warehouse");
  if (!dispatchIds.length || dispatchIds.length > 200) return { error: "Choose between 1 and 200 dispatches." };
  const supabase = await createClient();
  let done = 0;
  const failed: { dispatchId: string; error: string }[] = [];
  for (const id of dispatchIds) {
    const { error } = await supabase.rpc("confirm_delivery", { p_dispatch_id: id, p_remarks: remarks || null, p_proof_path: null });
    if (error) failed.push({ dispatchId: id, error: error.message });
    else done++;
  }
  if (done) await flushPushLater();
  revalidatePath("/dispatch");
  return { done, failed };
}
