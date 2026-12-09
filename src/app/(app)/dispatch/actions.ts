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
