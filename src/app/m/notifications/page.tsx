import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { Note } from "@/lib/field-pulse";
import { NotificationList } from "./notification-list";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  await requireRole("salesman", "manager", "super_admin");
  const supabase = await createClient();
  const { data } = await supabase.from("notifications").select("id, kind, title, body, url, tone, created_at, read_at").order("created_at", { ascending: false }).limit(80);
  return <NotificationList notes={(data ?? []) as Note[]} />;
}
