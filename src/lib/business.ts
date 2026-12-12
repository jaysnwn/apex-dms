import "server-only";

import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { paymentMethodsFrom, termsFor, type CustomerTerm, type PaymentMethod, type Terms } from "@/lib/business-shared";

export type BusinessSettings = { paymentMethods: PaymentMethod[]; customerTerm: CustomerTerm; terms: Terms; supplyChain: boolean };

// The current business's own choices (Admin -> Company), once per request.
// Nothing saved = Apex's behaviour: cash and UPI, "Retailers".
export const getBusinessSettings = cache(async (): Promise<BusinessSettings> => {
  const supabase = await createClient();
  const { data } = await supabase.from("company_settings").select("payment_methods, customer_term, supply_chain").limit(1).maybeSingle();
  const customerTerm: CustomerTerm = data?.customer_term === "distributor" ? "distributor" : "retailer";
  return { paymentMethods: paymentMethodsFrom(data?.payment_methods), customerTerm, terms: termsFor(customerTerm), supplyChain: data?.supply_chain === true };
});
