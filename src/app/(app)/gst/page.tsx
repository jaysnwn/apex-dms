import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { currentMonth, parseMonth } from "@/lib/gst-returns";
import { GST_TABS } from "./tabs";

// /gst opens this month; the month box submits here (?month=2026-11&tab=…).
export default async function GstStart({ searchParams }: { searchParams: Promise<{ month?: string; tab?: string }> }) {
  await requireRole("ca", "super_admin", "manager");
  const sp = await searchParams;
  const month = parseMonth(sp.month)?.month ?? currentMonth();
  const tab = GST_TABS.some((t) => t.key === sp.tab) ? sp.tab : GST_TABS[0].key;
  redirect(`/gst/${month}/${tab}`);
}
