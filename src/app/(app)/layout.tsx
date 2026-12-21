export const dynamic = "force-dynamic";

import { DeviceGuard } from "@/components/device-guard";
import { ErrorListener } from "@/components/error-listener";
import { Shell } from "@/components/shell";
import { OfficeBanner } from "@/components/office-banner";
import { createClient } from "@/lib/supabase/server";
import type { OfficeState } from "@/lib/office-actions";
import { requireRole } from "@/lib/auth";
import { modulesFor, ROLE_LABELS, ROLES } from "@/lib/roles";
import { getTenantContext } from "@/lib/tenant";
import { getCompanyLogoUrl } from "@/lib/branding";
import { getBusinessSettings } from "@/lib/business";
import { headers } from "next/headers";
import { REQUEST_START_HEADER, stopwatch } from "@/lib/timing";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const sw = stopwatch("layout.app", (await headers()).get(REQUEST_START_HEADER));
  // Every role has the shell; each page decides who may open it (the CA: GST filing only).
  const { profile, tenant } = await requireRole(...ROLES);
  sw.mark("auth");
  const needsOffice = profile.role === "manager";   // a Manager's office check-in and view-only notice (0073)
  const [{ open }, logoUrl, business, office, viewOnly] = await Promise.all([
    getTenantContext(), getCompanyLogoUrl(), getBusinessSettings(),
    needsOffice ? createClient().then((s) => s.rpc("office_day_state")).then((r) => (r.data as unknown as OfficeState) ?? null) : Promise.resolve(null),
    needsOffice ? createClient().then((s) => s.rpc("is_view_only")).then((r) => r.data === true) : Promise.resolve(false),
  ]);
  sw.mark("brands");
  sw.done();

  return (
    <Shell
      modules={modulesFor(profile.role).filter((m) => (m.key !== "supply" && m.key !== "packaging") || business.supplyChain)}
      role={profile.role}
      userName={profile.full_name}
      roleLabel={ROLE_LABELS[profile.role]}
      orgName={tenant.display_name}
      logoUrl={logoUrl}
      canSwitchOrg={open.length > 1}
      customers={business.terms.many}
    >
      <ErrorListener />
      <DeviceGuard />
      {needsOffice && <OfficeBanner state={office} viewOnly={viewOnly} />}
      {children}
    </Shell>
  );
}
