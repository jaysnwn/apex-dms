import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { OfficeState } from "@/lib/office-actions";
import { PageHeader } from "@/components/ui";
import { OfficeSelf } from "./office-self";

export const metadata: Metadata = { title: "Office check-in" };

// A Manager's (or salesman's, from the office app) own office check-in (0073).
export default async function OfficePage() {
  await requireRole("manager", "salesman");
  const { data } = await (await createClient()).rpc("office_day_state");
  return (
    <>
      <PageHeader title="Office check-in" description="A selfie at the office when you arrive, and again when you leave." />
      <OfficeSelf state={(data as unknown as OfficeState) ?? null} />
    </>
  );
}
