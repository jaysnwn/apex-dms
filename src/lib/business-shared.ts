// Per-business settings that change what screens show (0054), safe to import
// in client components. Read them on the server with getBusinessSettings()
// (src/lib/business.ts) and pass them down.

export type PaymentMethod = "cash" | "upi" | "bank_transfer" | "cheque";
export type CustomerTerm = "retailer" | "distributor";

// Order shown on the payment screen and in Admin -> Company.
export const ALL_PAYMENT_METHODS: PaymentMethod[] = ["cash", "upi", "bank_transfer", "cheque"];

// A business that never chose (NULL) works as Apex always has: cash and UPI, "Retailers".
export const DEFAULT_PAYMENT_METHODS: PaymentMethod[] = ["cash", "upi"];
export const DEFAULT_CUSTOMER_TERM: CustomerTerm = "retailer";

export type Terms = { one: string; many: string; oneLower: string; manyLower: string };

export function termsFor(term: CustomerTerm | null | undefined): Terms {
  return term === "distributor"
    ? { one: "Distributor", many: "Distributors", oneLower: "distributor", manyLower: "distributors" }
    : { one: "Retailer", many: "Retailers", oneLower: "retailer", manyLower: "retailers" };
}

export function paymentMethodsFrom(value: readonly string[] | null | undefined): PaymentMethod[] {
  const picked = ALL_PAYMENT_METHODS.filter((m) => value?.includes(m));
  return picked.length ? picked : DEFAULT_PAYMENT_METHODS;
}
