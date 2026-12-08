// The GST filing tabs, in the order a GSTR-1 is worked through, then purchases.
export const GST_TABS = [
  { key: "gst-shops", label: "Shops with GST number" },
  { key: "non-gst-shops", label: "Shops without GST number" },
  { key: "credit-notes", label: "Credit notes" },
  { key: "cancelled", label: "Cancelled invoices" },
  { key: "purchases", label: "Purchases" },
] as const;
export type GstTab = (typeof GST_TABS)[number]["key"];
