import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { inr } from "@/lib/format";
import { todayIST } from "@/lib/gst";
import { Button, Input, Select } from "@/components/ui";
import { activeSalesmen } from "../../sales/data";
import { OfficeEntriesTable, type OfficeEntry } from "./office-entries";

export const metadata: Metadata = { title: "Office entries" };

// Orders and payments the office entered that count in no salesman's target,
// so a Manager / Super Admin can put each one in the right salesman's target.
export default async function OfficeEntriesPage({ searchParams }: { searchParams: Promise<{ month?: string; kind?: string }> }) {
  const { profile } = await requireRole("super_admin", "manager", "billing");
  const sp = await searchParams;
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : todayIST().slice(0, 7);
  const kind = sp.kind === "order" || sp.kind === "payment" ? sp.kind : "";
  const [y, m] = month.split("-").map(Number);
  const from = `${month}-01`;
  const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const supabase = await createClient();
  const [{ data }, { data: salesmen }] = await Promise.all([
    supabase.rpc("office_entries", { p_from: from, p_to: to }),
    activeSalesmen(),
  ]);
  const rows = ((data ?? []) as OfficeEntry[]).filter((r) => !kind || r.kind === kind);
  const total = (k: string) => rows.filter((r) => r.kind === k).reduce((t, r) => t + Number(r.amount), 0);
  const canAssign = profile.role === "super_admin" || profile.role === "manager";

  return (
    <>
      <p className="mb-4 text-sm text-slate-600">
        Orders and payments entered by the office that count in no salesman&apos;s target. If a salesman took the order or the money and the office entered it for him,
        {canAssign ? " choose him and save: it then counts in his target and shows in his app." : " ask a Manager or Super Admin to put it in his target."}
      </p>

      <form className="mb-4 grid gap-2 sm:grid-cols-4">
        <Input type="month" name="month" defaultValue={month} aria-label="Month" />
        <Select name="kind" defaultValue={kind} aria-label="Type">
          <option value="">Orders and payments</option>
          <option value="order">Orders</option>
          <option value="payment">Payments</option>
        </Select>
        <Button type="submit" variant="secondary">Filter</Button>
      </form>

      {rows.length > 0 && (
        <p className="mb-3 text-sm text-slate-600">
          {rows.length} entr{rows.length === 1 ? "y" : "ies"} · orders <b className="tabular">{inr(total("order"), { decimals: false })}</b> · payments <b className="tabular">{inr(total("payment"), { decimals: false })}</b>
        </p>
      )}
      <OfficeEntriesTable rows={rows} salesmen={salesmen} canAssign={canAssign} />
    </>
  );
}
