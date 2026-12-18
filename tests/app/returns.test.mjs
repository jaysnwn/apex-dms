// Which invoice a returned product is taken from (src/lib/returns.ts).
import assert from "node:assert/strict";
const { allocateReturn, estimateCredit, replaceNow } = await import("./build/returns.mjs");
const ok = (name, fn) => { fn(); console.log("ok  " + name); };

const line = (id, inv, product, qty, returned = 0, over = {}) => ({
  invoice_line_id: id, invoice_id: inv, invoice_no: inv, invoice_date: "2026-11-01", product_id: product, product_name: product, sku: product,
  barcode: null, unit_code: "PCS", qty, returned, line_total: qty * 100.4, written_off: false, ...over,
});
const lines = [line("l1", "A", "neck", 2), line("l2", "B", "neck", 5, 1), line("l3", "B", "cable", 3)]; // oldest first
const row = (key, productId, qty, picks = null) => ({ key, productId, qty, picks });
const plain = (m) => Object.fromEntries(m);

ok("one unit comes from the oldest invoice", () => {
  const r = allocateReturn([row("r", "neck", 1)], lines).get("r");
  assert.deepEqual(plain(r.take), { l1: 1 });
  assert.equal(r.short, 0);
});
ok("more than the oldest has goes on to the next invoice", () => {
  assert.deepEqual(plain(allocateReturn([row("r", "neck", 4)], lines).get("r").take), { l1: 2, l2: 2 });
});
ok("more than was sold is reported, returned units not counted twice", () => {
  const r = allocateReturn([row("r", "neck", 9)], lines).get("r");
  assert.deepEqual(plain(r.take), { l1: 2, l2: 4 });
  assert.equal(r.short, 3);
});
ok("two rows of the same product share the invoices", () => {
  const a = allocateReturn([row("good", "neck", 1), row("bad", "neck", 2)], lines);
  assert.deepEqual(plain(a.get("good").take), { l1: 1 });
  assert.deepEqual(plain(a.get("bad").take), { l1: 1, l2: 1 });
});
ok("a row picked by hand takes its units before the oldest-first rows", () => {
  const a = allocateReturn([row("auto", "neck", 1), row("hand", "neck", 0, { l1: 2 })], lines);
  assert.deepEqual(plain(a.get("hand").take), { l1: 2 });
  assert.deepEqual(plain(a.get("auto").take), { l2: 1 });
});
ok("an invoice with a write-off is skipped", () => {
  const w = [line("l0", "Z", "neck", 9, 0, { written_off: true }), ...lines];
  assert.deepEqual(plain(allocateReturn([row("r", "neck", 1)], w).get("r").take), { l1: 1 });
});
ok("the estimate is whole rupees per invoice", () => {
  const a = allocateReturn([row("r", "neck", 4)], lines);
  const e = estimateCredit([...a.values()].map((x) => x.take), lines);
  assert.deepEqual(e.invoices.map((i) => i.amount), [201, 201]);
  assert.equal(e.total, 402);
});
ok("units the shop paid for go before older free ones", () => {
  const f = [line("free", "A", "neck", 2, 0, { line_total: 0 }), line("paid", "B", "neck", 1)];
  assert.deepEqual(plain(allocateReturn([row("r", "neck", 1)], f).get("r").take), { paid: 1 });
  assert.deepEqual(plain(allocateReturn([row("r", "neck", 2)], f).get("r").take), { paid: 1, free: 1 });
});
ok("a free item comes back for no credit", () => {
  const f = [line("free", "A", "neck", 2, 0, { line_total: 0 })];
  const take = allocateReturn([row("r", "neck", 1)], f).get("r").take;
  assert.deepEqual(estimateCredit([take], f), { invoices: [{ invoiceNo: "A", amount: 0 }], total: 0 });
});
ok("a replacement takes what is free in stock and leaves the rest pending", () => {
  assert.deepEqual(replaceNow(3, 10), { now: 3, wait: 0 });
  assert.deepEqual(replaceNow(3, 2), { now: 2, wait: 1 });
  assert.deepEqual(replaceNow(2, 1.5), { now: 1, wait: 1 }); // never half a piece
  assert.deepEqual(replaceNow(1, 0), { now: 0, wait: 1 });
  assert.deepEqual(replaceNow(1, -4), { now: 0, wait: 1 }); // more promised than there is
});
