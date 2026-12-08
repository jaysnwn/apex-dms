import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext, type TenantSummary } from "@/lib/tenant";
import { STAFF, type AppRole } from "@/lib/roles";

// The signed-in person. role and is_active are their role and status in the
// business (tenant) this request works in — a person can be a salesman for
// one distributor and a manager for another.
export type Profile = {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  role: AppRole;
  is_active: boolean;
  created_at: string;
};

// The signed-in user, their profile and their business, once per request.
export const getSession = cache(async () => {
  const supabase = await createClient();
  // The middleware has just verified and refreshed this session; getClaims
  // checks the token's signature again without a trip to the auth server
  // (when the project uses asymmetric signing keys). What a person may see is
  // still decided by the database from this same token.
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) return null;
  const user = { id: claims.sub as string, email: (claims.email as string | undefined) ?? null };

  const [{ data: person }, ctx] = await Promise.all([
    supabase.from("profiles").select("id, full_name, email, phone, created_at").eq("id", user.id).single(),
    getTenantContext(),
  ]);

  const tenant: TenantSummary | null = ctx.current;
  const profile: Profile | null = person
    ? { ...(person as Omit<Profile, "role" | "is_active">), role: tenant?.role ?? "salesman", is_active: !!tenant }
    : null;

  return { user, profile, tenant, tenants: ctx.tenants };
});

// Use at the top of every protected page / server action.
// Pass roles to restrict; omit for "anyone who works in the modules" (not the CA).
// A CA who reaches any other page is sent to GST filing, the only page he has.
export async function requireRole(...roles: AppRole[]) {
  const session = await getSession();
  if (!session) redirect("/login");
  const { profile, tenant } = session;
  // No business to work in (none chosen, membership switched off, business
  // suspended): the organisation page explains and lets them pick or sign out.
  if (!profile || !tenant) redirect("/select-org");
  const allowed = roles.length > 0 ? roles : STAFF;
  if (!allowed.includes(profile.role)) redirect(profile.role === "ca" ? "/gst" : "/dashboard?denied=1");
  return { user: session.user, profile, tenant };
}
