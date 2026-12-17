import type { Metadata } from "next";
import { History, Undo2 } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { Button, Input } from "@/components/ui";
import { SectionBoxes } from "@/components/section-boxes";

export const metadata: Metadata = { title: "Returns" };

// The start page of Returns: a search and two boxes, nothing else. The search opens
// Past returns with what was typed.
export default async function ReturnsHome() {
  await requireRole("super_admin", "manager", "billing");
  return (
    <div className="max-w-4xl space-y-5">
      <form action="/sales/returns/past" className="flex gap-2">
        <Input name="q" type="search" required aria-label="Search past returns" placeholder="Search a shop, product or credit note" className="h-12 text-base" />
        <Button type="submit" className="h-12 px-6">Search</Button>
      </form>
      <SectionBoxes sideBySide boxes={[
        { href: "/sales/returns/new", label: "New return", icon: Undo2, primary: true, line: "Take a product back and give a credit note." },
        { href: "/sales/returns/past", label: "Past returns", icon: History, line: "Everything shops have returned." },
      ]} />
    </div>
  );
}
