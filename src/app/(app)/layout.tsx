export const dynamic = "force-dynamic";

import { DeviceGuard } from "@/components/device-guard";
import { ErrorListener } from "@/components/error-listener";
import { Shell } from "@/components/shell";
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
  const [{ open }, logoUrl, business] = await Promise.all([getTenantContext(), getCompanyLogoUrl(), getBusinessSettings()]);
  sw.mark("brands");
  sw.done();

  return (
    <Shell
      modules={modulesFor(profile.role).filter((m) => m.key !== "supply" || business.supplyChain)}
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
      {children}
    </Shell>
  );
}
