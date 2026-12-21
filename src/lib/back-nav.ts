// Where the Back button in the top bar goes.
//
//   1. The screen you came from in this tab, so a list comes back with its filters.
//      A New/Edit form you already left is skipped: after saving an invoice, Back
//      goes to the list you started from, not to an empty form.
//   2. Opened from a link or a new tab: one level up (invoice → Invoices → Sales).
//
// Pure functions, so tests/app can run them without a browser.

// Every screen inside the two shells. tests/app/back-nav.test.mjs checks this list
// against the page files, so a new page cannot be forgotten here.
export const SCREENS = [
  "/account", "/admin/audit", "/admin/health", "/admin/settings", "/admin/users", "/coming/[module]",
  "/dashboard", "/dispatch",
  "/expenses", "/expenses/all", "/expenses/approve", "/expenses/categories", "/expenses/mine", "/expenses/new", "/expenses/reimburse",
  "/gst", "/gst/[month]/[tab]", "/import",
  "/hr", "/hr/advances", "/hr/attendance", "/hr/employees", "/hr/employees/[id]", "/hr/employees/[id]/edit", "/hr/employees/new",
  "/hr/attendance/days", "/hr/attendance/days/[id]", "/hr/attendance/monthly", "/hr/attendance/places",
  "/hr/holidays", "/hr/leave", "/hr/leave/new", "/hr/leave/types", "/hr/me", "/hr/me/payslips/[id]",
  "/hr/payroll", "/hr/payroll/[month]", "/hr/payroll/[month]/[employee]",
  "/m", "/m/collect", "/m/collections", "/m/expenses", "/m/incentive", "/m/leave", "/m/leave/payslip/[id]", "/m/more", "/m/notifications", "/m/order", "/m/orders", "/m/orders/[id]", "/m/orders/[id]/edit",
  "/m/outlets", "/m/outlets/[id]", "/m/outlets/new", "/m/route", "/m/routes", "/m/routes/[id]",
  "/notifications", "/office",
  "/command", "/command/salesman/[id]",
  "/payments", "/payments/[id]", "/payments/new", "/payments/office", "/payments/outstanding", "/payments/promises", "/payments/verify",
  "/products", "/products/[id]", "/products/[id]/edit", "/products/new", "/products/settings",
  "/purchases", "/purchases/[id]", "/purchases/[id]/edit", "/purchases/bills", "/purchases/new", "/purchases/orders", "/purchases/group",
  "/purchases/payables", "/purchases/payments", "/purchases/payments/[id]", "/purchases/payments/new", "/purchases/receive",
  "/purchases/reorder", "/purchases/suppliers", "/purchases/suppliers/[id]", "/purchases/suppliers/[id]/edit", "/purchases/suppliers/new",
  "/reports", "/reports/[key]", "/reports/statements",
  "/retailers", "/retailers/[id]", "/retailers/[id]/edit", "/retailers/new", "/retailers/personal", "/retailers/routes",
  "/routes", "/routes/assignments", "/routes/incentives", "/routes/incentives/[salesman]", "/routes/incentives/scheme",
  "/routes/manage", "/routes/manage/[id]", "/routes/places", "/routes/plan", "/routes/targets", "/routes/today",
  "/sales", "/sales/invoices", "/sales/invoices/[id]", "/sales/invoices/[id]/edit", "/sales/new", "/sales/orders/[id]",
  "/sales/orders/[id]/edit", "/sales/pending", "/sales/quotations", "/sales/returns", "/sales/returns/[id]", "/sales/returns/new", "/sales/returns/past",
  "/stock", "/stock/counts", "/stock/counts/[id]", "/stock/damaged", "/stock/entry", "/stock/movements", "/stock/reports", "/stock/warehouses",
  "/supply", "/supply/batches", "/supply/orders", "/supply/orders/[id]", "/supply/orders/[id]/edit", "/supply/orders/[id]/receive",
  "/supply/orders/new", "/supply/receiving", "/supply/shipments", "/supply/shipments/[id]", "/supply/shipments/[id]/edit",
  "/supply/shipments/new", "/supply/money", "/supply/money/bills/[id]", "/supply/money/bills/new", "/supply/money/payments/[id]",
  "/supply/money/payments/new", "/command/supply", "/command/business",
  "/packaging", "/packaging/new", "/packaging/[id]", "/packaging/[id]/edit", "/packaging/[id]/items/new",
  "/packaging/items/[id]", "/packaging/items/[id]/edit", "/packaging/review", "/packaging/quotes", "/packaging/stock",
  "/packaging/orders", "/packaging/orders/new", "/packaging/orders/[id]", "/packaging/orders/[id]/edit", "/packaging/orders/[id]/receive",
  "/supply/costing", "/supply/costing/[productId]", "/packaging/packing", "/packaging/packing/new", "/packaging/packing/[id]",
  "/supply/transfers", "/supply/transfers/new", "/supply/transfers/[id]",
  "/supply/quotations", "/supply/quotations/new", "/supply/quotations/[id]",
];

// A level that has no screen of its own, and the screen that stands for it.
const STANDS_FOR: Record<string, string> = {
  "/sales/orders": "/sales/quotations",
  "/packaging/items": "/packaging",
};

// Pages that only send you on to one of their own screens (Purchases opens Orders,
// GST filing opens the current month). Back never goes there: from the screen they
// open it would land on the same screen again.
const ONLY_REDIRECT = new Set(["/purchases", "/gst", "/retailers/routes", "/supply"]);

// The home screen, and for a home that only redirects (GST filing, for the CA)
// every screen under it.
export function isHome(path: string, home: string): boolean {
  return path === home || (ONLY_REDIRECT.has(home) && path.startsWith(home + "/"));
}

const split = (p: string) => p.split("/").filter(Boolean);

export function isScreen(path: string): boolean {
  if (ONLY_REDIRECT.has(path)) return false;
  const segs = split(path);
  return SCREENS.some((s) => {
    const pat = split(s);
    return pat.length === segs.length && pat.every((x, i) => x.startsWith("[") || x === segs[i]);
  });
}

// One level up to the nearest screen; the home screen when there is none.
export function parentOf(path: string, home: string): string {
  const segs = split(path);
  for (let n = segs.length - 1; n > 0; n--) {
    const up = "/" + segs.slice(0, n).join("/");
    if (STANDS_FOR[up]) return STANDS_FOR[up];
    if (up !== home && isScreen(up)) return up;
  }
  return home;
}

const isForm = (path: string) => /\/(new|edit)$/.test(path);

export type TrailEntry = { path: string; href: string; title?: string };

// Record a screen being shown. A change of filters on the same screen replaces it;
// returning to the screen before it (browser Back, or this button) steps back.
export function visit(trail: TrailEntry[], path: string, href: string, max = 40): TrailEntry[] {
  const last = trail[trail.length - 1];
  if (last?.path === path) return [...trail.slice(0, -1), { ...last, href }];
  const prev = trail[trail.length - 2];
  if (prev?.path === path) return [...trail.slice(0, -2), { ...prev, href }];
  return [...trail, { path, href }].slice(-max);
}

export function nameTitle(trail: TrailEntry[], path: string, title: string): TrailEntry[] {
  return trail.map((e) => (e.path === path ? { ...e, title } : e));
}

// Where Back goes from `path`, and how far the trail is cut when it is pressed
// (`keep`: the number of entries that stay, the target being the last of them).
// Going up a level starts the trail afresh, so Back from there goes up again
// instead of returning to the screen just left.
export function backTarget(trail: TrailEntry[], path: string, home: string): { href: string; title?: string; keep: number } | null {
  if (isHome(path, home)) return null;
  const end = trail[trail.length - 1]?.path === path ? trail.length - 1 : trail.length;
  for (let i = end - 1; i >= 0; i--) {
    const e = trail[i];
    if (e.path === path || isForm(e.path) || !isScreen(e.path)) continue;
    return { href: e.href, title: e.title, keep: i + 1 };
  }
  return { href: parentOf(path, home), keep: 0 };
}
