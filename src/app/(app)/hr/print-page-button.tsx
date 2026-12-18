"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui";

// Prints the payslip on this page (the menu and top bar are left out).
export function PrintPageButton() {
  return <Button variant="secondary" onClick={() => window.print()}><Printer className="size-4" aria-hidden /> Print</Button>;
}
