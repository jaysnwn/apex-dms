import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { getOutlets, type Outlet } from "../data";
import { CollectPicker } from "./collect-picker";

export const metadata: Metadata = { title: "Collect payment" };

export default async function CollectPage() {
  const { user } = await requireRole("salesman", "manager", "super_admin");
  const supabase = await createClient();
  let outlets: Outlet[] | null = null;
  try {
    outlets = await getOutlets(supabase, user.id);
  } catch {
    outlets = null; // the phone's copy is used
  }
  return <CollectPicker initial={outlets} />;
}
