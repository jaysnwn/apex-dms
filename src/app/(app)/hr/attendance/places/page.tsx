import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PlacesEditor } from "./places-editor";

export const metadata: Metadata = { title: "Office places" };

// Where Salesmen and Managers may check in, and the late time (Super Admin, 0073).
export default async function OfficePlacesPage() {
  await requireRole("super_admin");
  const sb = await createClient();
  const [{ data: places }, { data: settings }] = await Promise.all([
    sb.from("attendance_places").select("id, name, latitude, longitude, radius_m, is_active").order("name"),
    sb.from("company_settings").select("late_after").maybeSingle(),
  ]);
  return (
    <PlacesEditor
      places={(places ?? []).map((p) => ({ id: p.id as string, name: p.name as string, lat: Number(p.latitude), lng: Number(p.longitude), radius: p.radius_m as number, active: p.is_active as boolean }))}
      lateAfter={String(settings?.late_after ?? "11:00:00").slice(0, 5)}
    />
  );
}
