import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { ROLE_LABELS, type AppRole } from "@/lib/roles";

// Logins of this business that are not linked to another employee yet (plus the
// one already linked to this employee).
export async function freeLogins(supabase: SupabaseClient, keep?: string | null) {
  const [{ data: people }, { data: linked }] = await Promise.all([
    supabase.from("tenant_people").select("id, full_name, role, is_active").neq("role", "ca").order("full_name"),
    supabase.from("hr_employees").select("user_id").not("user_id", "is", null),
  ]);
  const taken = new Set((linked ?? []).map((l) => l.user_id as string));
  return (people ?? [])
    .filter((p) => p.id === keep || (p.is_active && !taken.has(p.id as string)))
    .map((p) => ({ id: p.id as string, full_name: p.full_name as string, role: p.role as string, roleLabel: ROLE_LABELS[p.role as AppRole] ?? p.role }));
}
