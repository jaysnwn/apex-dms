// Write-offs (migration 0047): why money left on an invoice was cleared without a payment.
export const WRITE_OFF_REASONS = {
  rounding: "Small amount left (rounding)",
  gift: "Gift / free item",
  bad_debt: "Shop won't pay (bad debt)",
  other: "Other",
} as const;
export type WriteOffReason = keyof typeof WRITE_OFF_REASONS;

export const writeOffReason = (r: string | null | undefined) => WRITE_OFF_REASONS[(r ?? "other") as WriteOffReason] ?? "Other";
