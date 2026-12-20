"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { STAFF } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/actions";

// The office's notifications (0072): read them, switch kinds off, big-order amount.

export async function markOfficeNotificationsRead(ids: string[] | null): Promise<{ ok: boolean }> {
  await requireRole(...STAFF);
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_notifications_read", { p_ids: ids && ids.length ? ids : null });
  revalidatePath("/notifications");
  return { ok: !error };
}

// One switch can cover several kinds (e.g. "your expenses" = approved, sent back, paid).
export async function setNotificationsMuted(kinds: string[], muted: boolean): Promise<{ ok?: boolean; error?: string }> {
  await requireRole(...STAFF);
  const clean = kinds.filter((k) => /^[a-z_]{2,40}$/.test(k)).slice(0, 10);
  if (!clean.length) return { error: "Unknown notification" };
  const supabase = await createClient();
  for (const k of clean) {
    const { error } = await supabase.rpc("set_notification_muted", { p_kind: k, p_muted: muted });
    if (error) return { error: dbError(error) };
  }
  return { ok: true };
}

export async function saveBigOrderAmount(amount: number | null): Promise<{ ok?: boolean; error?: string }> {
  await requireRole("super_admin");
  if (amount !== null && (!Number.isFinite(amount) || amount <= 0 || amount > 1e10)) return { error: "Enter an amount above zero, or leave it empty to switch off." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_big_order_amount", { p_amount: (amount === null ? null : Math.round(amount)) as number });
  if (error) return { error: dbError(error) };
  return { ok: true };
}
