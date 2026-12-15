import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";

export default async function SupplyIndex() {
  const { profile } = await requireRole("super_admin", "manager", "warehouse");
  redirect(profile.role === "warehouse" ? "/supply/receiving" : "/supply/orders");
}
