import type { AppRole } from "@/lib/roles";

// Who opens GST filing: the CA, the office (Super Admin, Manager) and Billing.
export const GST_ROLES: AppRole[] = ["ca", "super_admin", "manager", "billing"];

// The GST filing tabs, in the order a GSTR-1 is worked through, then purchases,
// then sending each shop its month on WhatsApp.
export const GST_TABS = [
  { key: "gst-shops", label: "Shops with GST number" },
  { key: "non-gst-shops", label: "Shops without GST number" },
  { key: "credit-notes", label: "Credit notes" },
  { key: "cancelled", label: "Cancelled invoices" },
  { key: "purchases", label: "Purchases" },
  { key: "send", label: "Send to shops" },
] as const;
export type GstTab = (typeof GST_TABS)[number]["key"];

// The CA files: no sending. Billing sends: sales tabs only, no purchase bills
// (Jay, 10-Dec-2026). Super Admin and Manager: everything.
export function gstTabsFor(role: AppRole) {
  return GST_TABS.filter((t) => (role === "ca" ? t.key !== "send" : role === "billing" ? t.key !== "purchases" : true));
}

// The Excel and the GSTR-1 file carry purchases too: for the CA and the office.
export const canDownloadReturns = (role: AppRole) => role !== "billing";
