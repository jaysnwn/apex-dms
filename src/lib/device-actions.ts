"use server";

import { cookies } from "next/headers";
import { requireRole } from "@/lib/auth";
import { ROLES } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import { KEEP_COOKIE } from "@/lib/tenant-shared";
import { keepCookieOptions } from "@/lib/device";

// "Log out there, use this device" (0056: every login, office and CA included).
// The other device's sign-in ends now: it is signed out on its next screen, and
// its refresh token stops working at the auth server. This device then stays
// signed in until the person signs out.
export async function claimThisDevice(label: string): Promise<{ ok?: boolean; error?: string }> {
  const { user } = await requireRole(...ROLES);
  const supabase = await createClient();
  const { error } = await supabase.rpc("device_claim", { p_label: String(label ?? "").slice(0, 120) });
  if (error) return { error: error.message };
  await supabase.auth.signOut({ scope: "others" }).catch(() => undefined);
  const jar = await cookies();
  if (jar.get(KEEP_COOKIE)?.value !== user.id) jar.set(KEEP_COOKIE, user.id, keepCookieOptions);
  return { ok: true };
}
