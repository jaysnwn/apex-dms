import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { currentMonth, parseMonth } from "@/lib/gst-returns";
import { GST_ROLES, gstTabsFor } from "./tabs";

// /gst opens this month; the month box submits here (?month=2026-11&tab=…).
export default async function GstStart({ searchParams }: { searchParams: Promise<{ month?: string; tab?: string }> }) {
  const { profile } = await requireRole(...GST_ROLES);
  const sp = await searchParams;
  const month = parseMonth(sp.month)?.month ?? currentMonth();
  const tabs = gstTabsFor(profile.role);
  const tab = tabs.some((t) => t.key === sp.tab) ? sp.tab : tabs[0].key;
  redirect(`/gst/${month}/${tab}`);
}
