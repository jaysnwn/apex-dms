import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { Card } from "@/components/ui";
import { RfqForm } from "../../quotation-actions";

export const metadata: Metadata = { title: "New request for quotation" };

export default async function NewRfqPage() {
  await requireRole("super_admin", "manager");
  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
      <Card className="p-5"><RfqForm /></Card>
      <Card className="h-fit p-5 text-sm text-slate-600">
        <h3 className="mb-2 font-semibold text-slate-900">How it works</h3>
        <ol className="list-decimal space-y-1.5 pl-4">
          <li>Ask suppliers for a price for this product and quantity.</li>
          <li>Enter each answer as a quote: price, MOQ, lead time, validity, terms.</li>
          <li>Compare them in rupees side by side and award one.</li>
          <li>Order from the awarded quote: the purchase order is filled in.</li>
        </ol>
      </Card>
    </div>
  );
}
