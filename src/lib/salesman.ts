// Whose target an order or payment counts in. "office" = no salesman.
export type SalesmanOption = { id: string; name: string };
export const OFFICE = "office";

export function salesmanName(value: string | null | undefined, salesmen: SalesmanOption[]) {
  if (!value || value === OFFICE) return "Office";
  return salesmen.find((s) => s.id === value)?.name ?? "A former salesman";
}
