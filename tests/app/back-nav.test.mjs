// The Back button in the top bar (src/lib/back-nav.ts).
import assert from "node:assert/strict";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
const { SCREENS, isScreen, parentOf, visit, backTarget } = await import("./build/back-nav.mjs");

const ok = (name, fn) => { fn(); console.log("ok  " + name); };

// Every page inside the two shells is in SCREENS, and nothing else is.
const app = new URL("../../src/app", import.meta.url).pathname;
const pages = [];
(function walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f === "page.tsx") pages.push("/" + relative(app, dir).split("/").filter((s) => !/^\(.*\)$/.test(s)).join("/"));
  }
})(app);
const outside = new Set(["/", "/login", "/login/[slug]", "/select-org"]);
ok("every screen has a place in the Back button's list", () => {
  assert.deepEqual([...SCREENS].sort(), pages.filter((p) => !outside.has(p)).sort());
});

const D = "/dashboard";
const e = (path, href = path, title) => ({ path, href, title });

ok("one level up when opened from a link", () => {
  assert.equal(parentOf("/sales/invoices/abc", D), "/sales/invoices");
  assert.equal(parentOf("/sales/invoices/abc/edit", D), "/sales/invoices/abc");
  assert.equal(parentOf("/sales/orders/abc", D), "/sales/quotations");
  assert.equal(parentOf("/supply/packaging/items/abc", D), "/supply/packaging");
  assert.equal(parentOf("/supply/packaging/abc/items/new", D), "/supply/packaging/abc");
  assert.equal(parentOf("/gst/2026-11/sales", D), D);
  assert.equal(parentOf("/admin/users", D), D);
  assert.equal(parentOf("/sales", D), D);
  assert.equal(parentOf("/m/orders/abc", "/m"), "/m/orders");
  assert.equal(parentOf("/m/route", "/m"), "/m");
  assert.equal(parentOf("/purchases/payments/new", D), "/purchases/payments");
});
ok("no Back on the home screen", () => {
  assert.equal(backTarget([e(D)], D, D), null);
  assert.equal(backTarget([], "/m", "/m"), null);
});
ok("back to the screen you came from, with its filters", () => {
  const t = [e("/retailers/r1", "/retailers/r1", "Sharma Mobiles"), e("/sales/invoices/i1")];
  assert.deepEqual(backTarget(t, "/sales/invoices/i1", D), { href: "/retailers/r1", title: "Sharma Mobiles", keep: 1 });
  const f = visit([e("/sales/invoices")], "/sales/invoices", "/sales/invoices?status=due");
  assert.equal(backTarget(visit(f, "/sales/invoices/i1", "/sales/invoices/i1"), "/sales/invoices/i1", D).href, "/sales/invoices?status=due");
});
ok("a finished New or Edit form is skipped", () => {
  let t = [e("/sales/quotations"), e("/sales/new"), e("/sales/orders/o1")];
  assert.equal(backTarget(t, "/sales/orders/o1", D).href, "/sales/quotations");
  t = visit(visit([e("/sales/invoices"), e("/sales/invoices/i1")], "/sales/invoices/i1/edit", "/sales/invoices/i1/edit"), "/sales/invoices/i1", "/sales/invoices/i1");
  assert.deepEqual(t.map((x) => x.path), ["/sales/invoices", "/sales/invoices/i1"]);
  assert.equal(backTarget(t, "/sales/invoices/i1", D).href, "/sales/invoices");
});
ok("browser Back steps the trail back too", () => {
  const t = visit([e("/stock"), e("/stock/movements")], "/stock", "/stock");
  assert.deepEqual(t.map((x) => x.path), ["/stock"]);
});
ok("going up a level does not bounce back down", () => {
  const b = backTarget([e("/sales/invoices/i1")], "/sales/invoices/i1", D);
  assert.deepEqual(b, { href: "/sales/invoices", keep: 0 });
  const t = visit([].slice(0, b.keep), "/sales/invoices", "/sales/invoices");
  assert.equal(backTarget(t, "/sales/invoices", D).href, "/sales");
});
ok("never to a page that only redirects back (Purchases, GST filing)", () => {
  assert.equal(parentOf("/purchases/orders", D), D);
  assert.equal(parentOf("/purchases/receive", D), D);
  assert.equal(parentOf("/purchases/suppliers/s1", D), "/purchases/suppliers");
  assert.equal(backTarget([e("/purchases"), e("/purchases/orders")], "/purchases/orders", D).href, D);
});
ok("the CA's GST screens are all home", () => {
  assert.equal(backTarget([], "/gst/2026-11/sales", "/gst"), null);
  assert.equal(backTarget([e("/gst/2026-11/sales"), e("/account")], "/account", "/gst").href, "/gst/2026-11/sales");
});
ok("sign-in and other outside pages are never a target", () => {
  assert.equal(isScreen("/login"), false);
  assert.equal(backTarget([e("/login"), e("/sales")], "/sales", D).href, D);
});
