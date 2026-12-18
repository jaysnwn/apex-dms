import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

export type TvLogin = { email: string; on: boolean } | null;

// This business's TV login, for the Users page (Super Admin only; the page checks).
// tv_screens has no reading rights for logins (0070), so the service key reads it.
export async function readTvLogin(tenantId: string): Promise<TvLogin> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("tv_screens")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1);
  const userId = data?.[0]?.user_id;
  if (!userId) return null;
  const { data: tv } = await admin.auth.admin.getUserById(userId);
  if (!tv.user?.email) return null;
  const banned = tv.user.banned_until ? new Date(tv.user.banned_until).getTime() > Date.now() : false;
  return { email: tv.user.email, on: !banned };
}
