import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { STAFF } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import { groupsFor } from "@/lib/notification-kinds";
import type { Note } from "@/lib/field-pulse";
import { PageHeader } from "@/components/ui";
import { NotificationView } from "./notification-view";

export const metadata: Metadata = { title: "Notifications" };

// Everyone's own notifications in the office app (0072): the list, phone
// notifications on this device, and which kinds to hear about.
export default async function NotificationsPage() {
  const { profile } = await requireRole(...STAFF);
  const supabase = await createClient();
  const [{ data: notes }, { data: settings }] = await Promise.all([
    supabase.from("notifications").select("id, kind, title, body, url, tone, created_at, read_at").order("created_at", { ascending: false }).limit(100),
    supabase.rpc("my_notification_settings"),
  ]);
  const s = (settings ?? {}) as { muted?: string[]; big_order_amount?: number | null };
  return (
    <>
      <PageHeader title="Notifications" description="Orders, payments, visits and approvals, as they happen. Also on your phone when you turn it on below." />
      <NotificationView
        notes={(notes ?? []) as Note[]}
        groups={groupsFor(profile.role)}
        muted={s.muted ?? []}
        bigOrderAmount={s.big_order_amount ?? null}
        canSetBigOrder={profile.role === "super_admin"}
      />
    </>
  );
}
