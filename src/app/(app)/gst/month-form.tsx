"use client";

import { usePathname } from "next/navigation";
import { Button, Input } from "@/components/ui";

// The month box. Showing another month keeps the tab that is open.
export function MonthForm({ month }: { month: string }) {
  const tab = usePathname().split("/")[3] ?? "";
  return (
    <form action="/gst" className="mb-4 grid gap-2 sm:grid-cols-[11rem_auto] sm:justify-start">
      {tab && <input type="hidden" name="tab" value={tab} />}
      <Input type="month" name="month" defaultValue={month} aria-label="Month" required />
      <Button type="submit" variant="secondary">Show</Button>
    </form>
  );
}
