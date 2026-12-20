export const dynamic = "force-dynamic";

import type { Metadata, Viewport } from "next";
import { requireRole } from "@/lib/auth";
import { ROLE_LABELS } from "@/lib/roles";
import { MobileShell } from "./mobile-shell";
import { ErrorListener } from "@/components/error-listener";
import { getCompanyLogoUrl } from "@/lib/branding";
import { createClient } from "@/lib/supabase/server";
import type { OfficeState } from "@/lib/office-actions";
import { OfficeLock } from "./office-lock";

export const metadata: Metadata = { title: { default: "DMS Sales", template: "%s · DMS Sales" } };
export const viewport: Viewport = { themeColor: "#ffffff", width: "device-width", initialScale: 1, viewportFit: "cover" };

// The salesman app. Managers and the Super Admin can open it too, to see what salesmen see.
export default async function FieldLayout({ children }: { children: React.ReactNode }) {
  const [{ profile, tenant }, logoUrl] = await Promise.all([requireRole("salesman", "manager", "super_admin"), getCompanyLogoUrl()]);
  // the salesman's day (0073): locked until he checks in at the office
  const { data: office } = await (await createClient()).rpc("office_day_state");
  return (
    <MobileShell name={profile.full_name || "Salesman"} roleLabel={ROLE_LABELS[profile.role]} orgName={tenant.display_name} logoUrl={logoUrl} tenantId={tenant.id}>
      <ErrorListener />
      <OfficeLock state={(office as unknown as OfficeState) ?? null}>{children}</OfficeLock>
    </MobileShell>
  );
}
