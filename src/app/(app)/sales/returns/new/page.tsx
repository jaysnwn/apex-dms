import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { getBusinessSettings } from "@/lib/business";
import type { PickerRetailer } from "../../actions";
import { ReturnForm } from "./return-form";

export const metadata: Metadata = { title: "New return" };

// Take products back from a shop and give a credit note or a new one. The shop's oldest invoice
// with the product is used unless another one is picked.
export default async function NewReturnPage({ searchParams }: { searchParams: Promise<{ retailer?: string }> }) {
  await requireRole("super_admin", "manager", "billing");
  const sp = await searchParams;
  const { terms } = await getBusinessSettings();
  let retailer: PickerRetailer | null = null;
  if (sp.retailer) {
    const supabase = await createClient();
    const [{ data: r }, { data: b }] = await Promise.all([
      supabase.from("retailer_directory").select("id, code, shop_name, owner_name, mobile, billing_city, billing_state_code, credit_days, credit_limit, status").eq("id", sp.retailer).maybeSingle(),
      supabase.from("retailer_balances").select("outstanding, overdue").eq("retailer_id", sp.retailer).maybeSingle(),
    ]);
    if (r) retailer = { ...r, credit_days: Number(r.credit_days), credit_limit: Number(r.credit_limit), outstanding: Number(b?.outstanding ?? 0), overdue: Number(b?.overdue ?? 0) } as PickerRetailer;
  }
  return <ReturnForm initialRetailer={retailer} terms={terms} />;
}
