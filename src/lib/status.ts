import type { Tone } from "@/components/ui";

// One colour language across the app:
//   green = done / paid / healthy      amber = waiting / due soon
//   red   = overdue / blocked / short  blue  = issued / in progress
//   violet = quotation / draft         teal  = dispatched / on the way
//   slate = cancelled / inactive

type S = Record<string, { label: string; tone: Tone }>;

export const ORDER_STATUS: S = {
  quotation: { label: "Quotation", tone: "violet" },
  invoiced: { label: "Pending dispatch", tone: "amber" },
  dispatched: { label: "Dispatched", tone: "teal" },
  delivered: { label: "Delivered", tone: "green" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

export const PURCHASE_STATUS: S = {
  ordered: { label: "Ordered · not received", tone: "amber" },
  received: { label: "Received", tone: "green" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

// Supply chain purchase orders (0055).
export const SUPPLY_ORDER_STATUS: S = {
  draft: { label: "Draft", tone: "slate" },
  pending_approval: { label: "Waiting for approval", tone: "amber" },
  approved: { label: "Approved", tone: "blue" },
  ordered: { label: "Ordered", tone: "blue" },
  in_production: { label: "In production", tone: "blue" },
  ready: { label: "Ready to ship", tone: "blue" },
  partly_received: { label: "Partly received", tone: "amber" },
  received: { label: "Received", tone: "green" },
  closed: { label: "Closed", tone: "slate" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

// Supply chain shipments (0057).
export const SHIPMENT_STATUS: S = {
  planned: { label: "Planned", tone: "violet" },
  in_transit: { label: "In transit", tone: "teal" },
  at_port: { label: "At port", tone: "amber" },
  cleared: { label: "Customs cleared", tone: "blue" },
  delivered: { label: "Delivered", tone: "green" },
  cancelled: { label: "Cancelled", tone: "slate" },
  costs_final: { label: "Costs final", tone: "green" },
  costs_reopened: { label: "Costs reopened", tone: "amber" },
};

export const SHIPMENT_MODE: Record<string, string> = { sea: "Sea", air: "Air", courier: "Courier", road: "Road" };

export const SHIPMENT_COST_TYPE: Record<string, string> = {
  freight: "Freight",
  insurance: "Insurance",
  customs_duty: "Customs duty (BCD)",
  sws: "Social welfare surcharge",
  import_igst: "IGST paid at import",
  port: "Port / terminal charges",
  cha: "Clearing agent (CHA)",
  transport: "Transport to warehouse",
  other: "Other",
};

// Supply chain bills and payments (0058).
export const SUPPLY_BILL_STATUS: S = {
  unpaid: { label: "Unpaid", tone: "amber" },
  part_paid: { label: "Part paid", tone: "blue" },
  paid: { label: "Paid", tone: "green" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

export const SUPPLY_BILL_KIND: Record<string, string> = { goods: "Goods (purchase order)", service: "Shipment costs", other: "Other" };

export const SUPPLY_PAY_METHOD: Record<string, string> = {
  tt: "Wire transfer (TT)",
  bank_transfer: "Bank transfer (NEFT / RTGS / IMPS)",
  upi: "UPI",
  cheque: "Cheque",
  cash: "Cash",
};

export const COST_BASIS: Record<string, string> = { value: "By value", qty: "By quantity", weight: "By weight", volume: "By volume" };

export const CURRENCY_LABEL: Record<string, string> = { CNY: "RMB", USD: "USD", INR: "INR" };
export const CURRENCY_SIGN: Record<string, string> = { CNY: "¥", USD: "$", INR: "₹" };

// What state a returned item came back in (0061). not_stocked = a return from before
// the condition was asked, whose items did not go back to stock.
export const RETURN_CONDITION: S = {
  good: { label: "Good", tone: "green" },
  damaged: { label: "Damaged", tone: "red" },
  defective: { label: "Has a problem", tone: "amber" },
  not_stocked: { label: "Not put in stock", tone: "slate" },
};

export const WAREHOUSE_PURPOSE: Record<string, string> = {
  receiving: "Receiving",
  qc_hold: "QC hold",
  rejected: "Rejected",
  production: "Packing / production",
};

// Packaging development (0064)
export const PACKAGING_KIND: Record<string, string> = {
  box: "Box", insert: "Insert / tray", manual: "Manual", sticker: "Sticker / label", sleeve: "Sleeve",
  carton: "Master carton", pouch: "Pouch / polybag", card: "Card (warranty, thank-you)", other: "Other",
};
export const PACKAGING_PROJECT_STATUS: S = {
  active: { label: "Active", tone: "blue" },
  on_hold: { label: "On hold", tone: "amber" },
  done: { label: "Done", tone: "green" },
  cancelled: { label: "Cancelled", tone: "slate" },
};
// Where a piece stands (packaging_item_status.stage), in the order it moves.
export const PACKAGING_STAGE: S = {
  not_started: { label: "No design yet", tone: "slate" },
  design: { label: "In design", tone: "violet" },
  in_review: { label: "Waiting for approval", tone: "amber" },
  changes: { label: "Changes asked", tone: "red" },
  approved: { label: "Design approved", tone: "teal" },
  ready: { label: "Sample approved", tone: "blue" },
  ordered: { label: "Ordered", tone: "green" },
  dropped: { label: "Dropped", tone: "slate" },
};
export const PACKAGING_VERSION_STATUS: S = {
  draft: { label: "Draft", tone: "violet" },
  in_review: { label: "Waiting for approval", tone: "amber" },
  approved: { label: "Approved", tone: "green" },
  changes_requested: { label: "Changes asked", tone: "red" },
  superseded: { label: "Replaced", tone: "slate" },
  discarded: { label: "Discarded", tone: "slate" },
};
export const PACKAGING_SAMPLE_STATUS: S = {
  pending: { label: "Being checked", tone: "amber" },
  approved: { label: "Approved", tone: "green" },
  rejected: { label: "Rejected", tone: "red" },
};
export const PACKAGING_SAMPLE_KIND: Record<string, string> = { digital_proof: "Digital proof", physical_sample: "Physical sample" };
export const PACKAGING_FILE_KIND: Record<string, string> = { artwork: "Artwork", dieline: "Dieline", mockup: "Mockup", photo: "Photo", other: "Other" };
export const PACKAGING_EVENT: Record<string, string> = {
  created: "Project started", edited: "Project edited",
  "status:active": "Reopened", "status:on_hold": "Put on hold", "status:done": "Marked done", "status:cancelled": "Cancelled",
  item_added: "Piece added", item_edited: "Specs edited", item_dropped: "Piece dropped", item_restored: "Piece brought back",
  version_created: "New design version", version_submit: "Sent for approval", version_withdraw: "Taken back",
  version_approve: "Design approved", version_changes: "Changes asked", version_discard: "Draft discarded",
  quote_added: "Quote added", quote_chosen: "Quote chosen", quote_unchosen: "Quote unchosen", quote_removed: "Quote removed",
  sample_added: "Sample added", sample_approved: "Sample approved", sample_rejected: "Sample rejected", sample_pending: "Sample reopened",
  comment: "Comment",
};

// Packing jobs and transfers (0065)
export const PACKING_STATUS: S = { done: { label: "Packed", tone: "green" }, cancelled: { label: "Cancelled", tone: "slate" } };
export const TRANSFER_STATUS: S = {
  in_transit: { label: "On the way", tone: "amber" },
  received: { label: "Received", tone: "green" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

export const RFQ_STATUS: S = {
  open: { label: "Waiting for quotes", tone: "blue" },
  awarded: { label: "Awarded", tone: "green" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

export const ITEM_TYPE: Record<string, string> = {
  finished: "Finished good",
  component: "Imported unit / component",
  packaging: "Packaging",
  consumable: "Consumable",
};

export const SUPPLIER_PAYMENT_STATUS: S = {
  paid: { label: "Paid", tone: "green" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

export const DUE_STATUS: S = {
  paid: { label: "Paid", tone: "green" },
  not_yet_due: { label: "Not yet due", tone: "blue" },
  due: { label: "Due today", tone: "amber" },
  overdue: { label: "Overdue", tone: "red" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

export const DISPATCH_STATUS: S = {
  pending: { label: "Waiting", tone: "amber" },
  picking: { label: "Picking", tone: "amber" },
  dispatched: { label: "On the way", tone: "teal" },
  delivered: { label: "Delivered", tone: "green" },
};

export const PAYMENT_STATUS: S = {
  received: { label: "Received", tone: "green" },
  cheque_pending: { label: "Cheque not cleared", tone: "amber" },
  bounced: { label: "Bounced", tone: "red" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

export const PAYMENT_METHOD: Record<string, string> = {
  cash: "Cash",
  upi: "UPI",
  bank_transfer: "Bank transfer",
  cheque: "Cheque",
};

export const PROMISE_STATUS: S = {
  open: { label: "Promised", tone: "amber" },
  kept: { label: "Kept", tone: "green" },
  broken: { label: "Broken", tone: "red" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

export const VISIT_STATUS: S = {
  planned: { label: "To visit", tone: "amber" },
  in_progress: { label: "At the shop", tone: "blue" },
  completed: { label: "Visited", tone: "green" },
  missed: { label: "Missed", tone: "red" },
  rescheduled: { label: "Rescheduled", tone: "violet" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

// Result of comparing the check-in GPS with the outlet's saved location.
export const GEO_STATUS: S = {
  verified: { label: "GPS verified", tone: "green" },
  outside: { label: "Outside shop area", tone: "red" },
  no_gps: { label: "No GPS", tone: "slate" },
  low_accuracy: { label: "Weak GPS", tone: "amber" },
  no_outlet_location: { label: "Shop location not saved", tone: "slate" },
};

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]; // ISO 1..7
export const ROUTE_FREQUENCY: Record<string, string> = { weekly: "Weekly", fortnightly: "Every 2 weeks", on_demand: "Only when planned" };
export const OUTLET_FREQUENCY: Record<string, string> = {
  every_visit: "Every route day",
  weekly: "Once a week",
  fortnightly: "Every 2 weeks",
  monthly: "Once a month",
};

// Expense statuses and categories: see src/lib/expense-labels.ts and the expense_categories table.

export const RETAILER_STATUS: S = {
  active: { label: "Active", tone: "green" },
  on_hold: { label: "On hold", tone: "amber" },
  blocked: { label: "Blocked", tone: "red" },
  inactive: { label: "Inactive", tone: "slate" },
};

export const RETAILER_CLASS: S = {
  star: { label: "★ Star Retailer", tone: "green" },
  average: { label: "Average Retailer", tone: "blue" },
  needs_attention: { label: "Needs Attention", tone: "amber" },
  high_credit_risk: { label: "High Credit Risk", tone: "red" },
};

export function ageingTone(bucket: string | null | undefined): Tone {
  if (!bucket) return "slate";
  if (bucket === "0-15") return "amber";
  return "red";
}
