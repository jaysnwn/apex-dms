"use client";

import { Select } from "@/components/ui";
import { OFFICE, salesmanName, type SalesmanOption } from "@/lib/salesman";

// The picker (Manager / Super Admin) or, for other office staff, the name it will count for.
export function SalesmanField({
  id, value, onChange, salesmen, canChoose, className,
}: {
  id: string;
  value: string;          // "" while the shop's salesman is being looked up
  onChange: (v: string) => void;
  salesmen: SalesmanOption[];
  canChoose: boolean;
  className?: string;
}) {
  if (!canChoose) return <span className="text-sm text-text">{value ? salesmanName(value, salesmen) : "…"}</span>;
  const known = !value || value === OFFICE || salesmen.some((s) => s.id === value);
  return (
    <Select id={id} value={value} disabled={!value} onChange={(e) => onChange(e.target.value)} className={className}>
      {!value && <option value="">Finding the shop&apos;s salesman…</option>}
      {salesmen.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      {!known && <option value={value}>{salesmanName(value, salesmen)}</option>}
      <option value={OFFICE}>Office (no salesman)</option>
    </Select>
  );
}
