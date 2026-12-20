"use server";

import { requireRole } from "@/lib/auth";
import { STAFF } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/actions";
import { flushPush } from "@/lib/push";

// Phone notifications for every login (the salesman app since 0049, the office
// since 0072): this device's subscription, and a test notification.

export async function savePushSubscription(sub: { endpoint: string; p256dh: string; auth: string }, userAgent: string): Promise<{ ok?: boolean; error?: string }> {
  await requireRole(...STAFF);
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_push_subscription", { p_endpoint: sub.endpoint, p_p256dh: sub.p256dh, p_auth: sub.auth, p_user_agent: userAgent.slice(0, 300) });
  if (error) return { error: dbError(error) };
  return { ok: true };
}

export async function deletePushSubscription(endpoint: string): Promise<{ ok: boolean }> {
  await requireRole(...STAFF);
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_push_subscription", { p_endpoint: endpoint });
  return { ok: !error };
}

// For the "Send me a test notification" button: proves the phone receives pushes.
export async function sendTestNotification(): Promise<{ ok?: boolean; sent?: number; error?: string }> {
  await requireRole(...STAFF);
  const supabase = await createClient();
  const { error } = await supabase.rpc("notify_me_test");
  if (error) return { error: dbError(error) };
  const r = await flushPush();
  return { ok: true, sent: r.sent };
}
