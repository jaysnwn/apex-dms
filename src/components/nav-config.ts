import {
  Activity, BarChart3, IdCard, Gauge, FileSpreadsheet, Boxes, LayoutDashboard, Package, PackagePlus, Receipt, Route, ScrollText,
  Settings, Ship, ShoppingCart, Store, Truck, Upload, Users, Wallet, PackageOpen, type LucideIcon,
} from "lucide-react";
import type { AppRole, ModuleDef, ModuleKey } from "@/lib/roles";

// How the menu is laid out. Which items each role sees still comes from src/lib/roles.ts.
export type NavItem = { key: string; module: ModuleKey; label: string; short?: string; href: string; icon: LucideIcon; match: (p: string) => boolean };
export type NavGroup = { label: string | null; items: NavItem[] };

const starts = (base: string) => (p: string) => p === base || p.startsWith(base + "/");

const ITEMS: (Omit<NavItem, "match"> & { match?: NavItem["match"]; group: string | null })[] = [
  { key: "dashboard", module: "dashboard", label: "Dashboard", short: "Home", href: "/dashboard", icon: LayoutDashboard, group: null },
  { key: "command", module: "command", label: "Command Center", short: "Command", href: "/command", icon: Gauge, group: null, match: starts("/command") },
  // One menu item for all of Sales. It opens /sales: four boxes (New sale,
  // Quotations, Pending for dispatch, Invoices), which then show as tabs.
  { key: "sales", module: "sales", label: "Sales", href: "/sales", icon: ShoppingCart, group: null, match: starts("/sales") },
  { key: "retailers", module: "retailers", label: "Retailers", href: "/retailers", icon: Store, group: "Customers" },
  { key: "routes", module: "routes", label: "Routes", href: "/routes", icon: Route, group: "Customers" },
  { key: "stock", module: "stock", label: "Inventory", short: "Stock", href: "/stock", icon: Boxes, group: "Inventory" },
  { key: "products", module: "products", label: "Products", href: "/products", icon: Package, group: "Inventory" },
  { key: "purchases", module: "purchases", label: "Purchases", href: "/purchases", icon: PackagePlus, group: "Inventory" },
  { key: "supply", module: "supply", label: "Supply chain", short: "Supply", href: "/supply", icon: Ship, group: "Inventory" },
  { key: "packaging", module: "packaging", label: "Packaging", href: "/packaging", icon: PackageOpen, group: "Inventory" },
  { key: "dispatch", module: "dispatch", label: "Dispatch", href: "/dispatch", icon: Truck, group: "Dispatch" },
  { key: "payments", module: "payments", label: "Payments", href: "/payments", icon: Wallet, group: "Accounts" },
  { key: "expenses", module: "expenses", label: "Expenses", href: "/expenses", icon: Receipt, group: "Accounts" },
  // Everyone: Super Admin / Manager run HR, the others see My leave & payslips there.
  { key: "hr", module: "hr", label: "HR", href: "/hr", icon: IdCard, group: "People" },
  { key: "reports", module: "reports", label: "Reports", href: "/reports", icon: BarChart3, group: "Reports" },
  { key: "gst", module: "gst", label: "GST filing", short: "GST", href: "/gst", icon: FileSpreadsheet, group: "Reports" },
  { key: "import", module: "import", label: "Import", href: "/import", icon: Upload, group: "Settings" },
  { key: "users", module: "users", label: "Users", href: "/admin/users", icon: Users, group: "Settings" },
  { key: "settings", module: "settings", label: "Company", href: "/admin/settings", icon: Settings, group: "Settings" },
  { key: "audit", module: "audit", label: "Audit log", href: "/admin/audit", icon: ScrollText, group: "Settings" },
  { key: "health", module: "health", label: "System health", href: "/admin/health", icon: Activity, group: "Settings" },
];

// customers = what this business calls its customers ("Retailers", or "Distributors"; Admin -> Company).
export function navFor(modules: ModuleDef[], customers = "Retailers"): NavGroup[] {
  const allowed = new Set(modules.map((m) => m.key));
  const groups: NavGroup[] = [];
  for (const it of ITEMS) {
    if (!allowed.has(it.module)) continue;
    const item: NavItem = { ...it, ...(it.key === "retailers" ? { label: customers } : {}), match: it.match ?? starts(it.href) };
    let g = groups.find((x) => x.label === it.group);
    if (!g) groups.push((g = { label: it.group, items: [] }));
    g.items.push(item);
  }
  return groups;
}

// Phone bottom bar: the 4 most-used places for each role, then "More".
const TABS: Record<AppRole, string[]> = {
  super_admin: ["dashboard", "sales", "payments", "dispatch"],
  manager: ["dashboard", "sales", "payments", "dispatch"],
  billing: ["dashboard", "sales", "payments", "retailers"],
  warehouse: ["dashboard", "dispatch", "stock", "purchases"],
  salesman: ["dashboard", "sales", "payments", "routes"],
  ca: ["gst"],
};

export function tabsFor(role: AppRole, groups: NavGroup[]): NavItem[] {
  const all = groups.flatMap((g) => g.items);
  return TABS[role].map((k) => all.find((i) => i.key === k)).filter((x): x is NavItem => Boolean(x));
}

// Quick actions for the command palette and shortcuts.
export type QuickAction = { key: string; label: string; href: string; module: ModuleKey; shortcut?: string; keywords?: string; roles?: AppRole[] };
export const QUICK_ACTIONS: QuickAction[] = [
  { key: "new-invoice", label: "New sale", href: "/sales/new", module: "sales", shortcut: "N", keywords: "bill billing invoice sale create quote order" },
  { key: "invoices", label: "Invoices", href: "/sales/invoices", module: "sales", shortcut: "I", keywords: "bills orders sales" },
  { key: "new-return", label: "New return (credit note)", href: "/sales/returns/new", module: "sales", roles: ["super_admin", "manager", "billing"], keywords: "damaged defective take back" },
  { key: "record-payment", label: "Record payment", href: "/payments/new", module: "payments", shortcut: "P", keywords: "collection receipt money" },
  { key: "new-retailer", label: "Add retailer", href: "/retailers/new", module: "retailers", keywords: "shop customer outlet" },
  { key: "stock-entry", label: "Stock entry", href: "/stock/entry", module: "stock", keywords: "inward outward adjust" },
  { key: "new-purchase", label: "New purchase", href: "/purchases/new", module: "purchases", keywords: "supplier order buy" },
  { key: "outstanding", label: "Outstanding & ageing", href: "/payments/outstanding", module: "payments", keywords: "overdue dues credit" },
  { key: "verify", label: "Verify collections", href: "/payments/verify", module: "payments", keywords: "salesman cash" },
  { key: "leave", label: "Apply for leave", href: "/hr/me", module: "hr", keywords: "holiday off absent vacation sick" },
  { key: "leave-requests", label: "Leave requests", href: "/hr/leave", module: "hr", roles: ["super_admin", "manager"], keywords: "approve leave holiday off" },
  { key: "payroll", label: "Payroll", href: "/hr/payroll", module: "hr", roles: ["super_admin"], keywords: "salary wages payslip pay staff" },
];

// "G then …" jumps.
export const GO_KEYS: { key: string; nav: string; label: string }[] = [
  { key: "d", nav: "dashboard", label: "Dashboard" },
  { key: "s", nav: "sales", label: "Sales" },
  { key: "r", nav: "retailers", label: "Retailers" },
  { key: "k", nav: "stock", label: "Inventory" },
  { key: "u", nav: "products", label: "Products" },
  { key: "b", nav: "purchases", label: "Purchases" },
  { key: "x", nav: "dispatch", label: "Dispatch" },
  { key: "p", nav: "payments", label: "Payments" },
  { key: "e", nav: "expenses", label: "Expenses" },
  { key: "t", nav: "reports", label: "Reports" },
];
