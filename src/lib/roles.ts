// Roles and the module map. The database (RLS) is the real gatekeeper;
// this file only decides what each role sees in the menu.

export type AppRole = "super_admin" | "manager" | "billing" | "warehouse" | "salesman" | "ca";

export const ROLES: AppRole[] = ["super_admin", "manager", "billing", "warehouse", "salesman", "ca"];

// Everyone who works in the modules. The CA (chartered accountant) is not one of
// them: he sees only GST filing (0046 keeps him out of everything else).
export const STAFF: AppRole[] = ["super_admin", "manager", "billing", "warehouse", "salesman"];

export const ROLE_LABELS: Record<AppRole, string> = {
  super_admin: "Super Administrator",
  manager: "Manager",
  billing: "Office / Billing Staff",
  warehouse: "Warehouse Staff",
  salesman: "Salesman",
  ca: "CA (GST filing)",
};

export type ModuleKey =
  | "dashboard"
  | "command"
  | "products"
  | "stock"
  | "purchases"
  | "retailers"
  | "sales"
  | "dispatch"
  | "payments"
  | "routes"
  | "expenses"
  | "hr"
  | "reports"
  | "gst"
  | "supply"
  | "packaging"
  | "import"
  | "users"
  | "audit"
  | "settings"
  | "health";

export type ModuleDef = {
  key: ModuleKey;
  label: string;
  href: string;
  milestone: "M0" | "M1" | "M2" | "M3" | "M4" | "M5" | "M6";
  ready: boolean;
  roles: AppRole[];
  group: "main" | "admin";
  description: string;
};

const ALL: AppRole[] = [...STAFF];

export const MODULES: ModuleDef[] = [
  { key: "dashboard", label: "Dashboard", href: "/dashboard", milestone: "M0", ready: true, roles: ALL, group: "main",
    description: "Today at a glance." },
  { key: "command", label: "Command Center", href: "/command", milestone: "M6", ready: true, roles: ["super_admin", "manager"], group: "main",
    description: "Sales, collections, salesman leaderboards and targets for any period." },
  { key: "products", label: "Products", href: "/products", milestone: "M1", ready: true, roles: ALL, group: "main",
    description: "Catalogue with photos, prices, GST, barcode search." },
  { key: "stock", label: "Inventory", href: "/stock", milestone: "M1", ready: true,
    roles: ["super_admin", "manager", "billing", "warehouse"], group: "main",
    description: "Stock in/out, transfers, adjustments, damage, reconciliation, valuation." },
  { key: "purchases", label: "Purchases", href: "/purchases", milestone: "M1", ready: true,
    roles: ["super_admin", "manager", "billing", "warehouse"], group: "main",
    description: "Purchase orders to suppliers, goods receipt, supplier bills and payments." },
  { key: "supply", label: "Supply chain", href: "/supply", milestone: "M6", ready: true,
    roles: ["super_admin", "manager", "warehouse"], group: "main",
    description: "China purchase orders in RMB, shipments with freight, duty and landed cost, supplier bills and payments in RMB / USD with exchange gain or loss, goods receipt with QC, batches and their cost. Only where the supply chain is switched on." },
  { key: "packaging", label: "Packaging", href: "/packaging", milestone: "M6", ready: true,
    roles: ["super_admin"], group: "main",
    description: "Packaging designs and approvals, printers and quotes, printer orders, packaging stock and packing. Super Admins only, where the supply chain is switched on." },
  { key: "retailers", label: "Retailers", href: "/retailers", milestone: "M1", ready: true, roles: ALL, group: "main",
    description: "Retailer profiles, duplicate detection, credit terms." },
  { key: "sales", label: "Sales", href: "/sales/new", milestone: "M2", ready: true,
    roles: ["super_admin", "manager", "billing", "salesman"], group: "main",
    description: "New order, quotations, pending dispatch, GST invoices." },
  { key: "dispatch", label: "Dispatch", href: "/dispatch", milestone: "M3", ready: true,
    roles: ["super_admin", "manager", "billing", "warehouse"], group: "main",
    description: "Picking lists, dispatch, delivery confirmation." },
  { key: "payments", label: "Payments", href: "/payments", milestone: "M4", ready: true,
    roles: ["super_admin", "manager", "billing", "salesman"], group: "main",
    description: "Collections, FIFO allocation, ageing, retailer statements." },
  { key: "routes", label: "Routes", href: "/routes", milestone: "M5", ready: true,
    roles: ["super_admin", "manager", "salesman"], group: "main",
    description: "Routes, visit schedules, targets, field app." },
  { key: "expenses", label: "Expenses", href: "/expenses", milestone: "M5", ready: true, roles: ALL, group: "main",
    description: "Expense claims with receipts and approvals." },
  { key: "hr", label: "HR", href: "/hr", milestone: "M6", ready: true, roles: ALL, group: "main",
    description: "Employees, holidays, leave (paid and unpaid), attendance, advances and monthly payroll with salesman incentive. Everyone sees his own leave and payslips." },
  { key: "reports", label: "Reports", href: "/reports", milestone: "M6", ready: true, roles: ALL, group: "main",
    description: "Sales, collections, stock, ageing and profit reports." },
  { key: "gst", label: "GST filing", href: "/gst", milestone: "M6", ready: true, roles: ["ca", "super_admin", "manager", "billing"], group: "main",
    description: "GST invoices and purchases by month: PDFs, Excel and the GSTR-1 file for the CA; each shop's month on WhatsApp." },
  { key: "import", label: "Import", href: "/import", milestone: "M1", ready: true, roles: ["super_admin", "manager"], group: "admin",
    description: "Bulk-load products, opening stock and retailers from Excel." },
  { key: "users", label: "Users", href: "/admin/users", milestone: "M0", ready: true, roles: ["super_admin"], group: "admin",
    description: "Create users, assign roles, reset passwords." },
  { key: "audit", label: "Audit log", href: "/admin/audit", milestone: "M0", ready: true,
    roles: ["super_admin", "manager"], group: "admin",
    description: "Who changed what, and when." },
  { key: "settings", label: "Company", href: "/admin/settings", milestone: "M0", ready: true, roles: ["super_admin"],
    group: "admin", description: "Company details, GSTIN, document prefix." },
  { key: "health", label: "System health", href: "/admin/health", milestone: "M0", ready: true, roles: ["super_admin"],
    group: "admin", description: "Errors, data size and storage use against the plan's limits." },
];

export function modulesFor(role: AppRole) {
  return MODULES.filter((m) => m.roles.includes(role));
}

export function getModule(key: string) {
  return MODULES.find((m) => m.key === key);
}
