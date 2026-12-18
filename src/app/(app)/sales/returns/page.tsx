import type { Metadata } from "next";
import { History, Undo2 } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { SectionBoxes } from "@/components/section-boxes";

export const metadata: Metadata = { title: "Returns" };

// The start page of Returns: two boxes, nothing else. The search is in Past returns.
export default async function ReturnsHome() {
  await requireRole("super_admin", "manager", "billing");
  const supabase = await createClient();
  const { count } = await supabase.from("returned_items").select("id", { count: "exact", head: true }).gt("waiting_qty", 0);
  const waiting = count ?? 0;
  return (
    <div className="max-w-4xl">
      <SectionBoxes sideBySide boxes={[
        { href: "/sales/returns/new", label: "New return", icon: Undo2, primary: true, line: "Take a product back and give a credit note or a new one." },
        { href: waiting > 0 ? "/sales/returns/past?show=pending" : "/sales/returns/past", label: "Past returns", icon: History, count: waiting, line: waiting > 0 ? `${waiting} replacement${waiting === 1 ? "" : "s"} still to give.` : "Everything shops have returned." },
      ]} />
    </div>
  );
}
