import type { Metadata } from "next";
import { History, Undo2 } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { SectionBoxes } from "@/components/section-boxes";

export const metadata: Metadata = { title: "Returns" };

// The start page of Returns: two boxes, nothing else. The search is in Past returns.
export default async function ReturnsHome() {
  await requireRole("super_admin", "manager", "billing");
  return (
    <div className="max-w-4xl">
      <SectionBoxes sideBySide boxes={[
        { href: "/sales/returns/new", label: "New return", icon: Undo2, primary: true, line: "Take a product back and give a credit note." },
        { href: "/sales/returns/past", label: "Past returns", icon: History, line: "Everything shops have returned." },
      ]} />
    </div>
  );
}
