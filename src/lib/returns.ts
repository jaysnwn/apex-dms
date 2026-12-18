// Returns by product (migration 0061): which invoice a returned item came from,
// and what state it came back in. Pure functions, so tests/app can run them.

export type ReturnCondition = "good" | "damaged" | "defective";
// What the shop gets for the item: money off (a credit note) or the same product, new (0063).
export type ReturnGive = "credit" | "replacement";

// What the person choosing sees. The last two go to the damaged products list.
export const RETURN_CONDITIONS: { key: ReturnCondition; label: string; help: string }[] = [
  { key: "good", label: "Good", help: "Goes back into stock and can be sold again." },
  { key: "damaged", label: "Damaged", help: "Goes to the damaged products list, not back into stock." },
  { key: "defective", label: "Has a problem", help: "Goes to the damaged products list, not back into stock." },
];

// One dispatched invoice line with something left to return (returnable_items()).
export type ReturnableLine = {
  invoice_line_id: string; invoice_id: string; invoice_no: string; invoice_date: string;
  product_id: string; product_name: string; sku: string; barcode: string | null; unit_code: string;
  qty: number; returned: number; line_total: number; written_off: boolean;
};

export type ReturnRow = {
  key: string;
  productId: string;
  qty: number; // oldest first: how many came back
  picks: Record<string, number> | null; // chosen by hand: invoice line -> units; null = oldest first
};

// Out of `want` units of a product, how many can be given now and how many wait for stock.
export const replaceNow = (want: number, available: number) => {
  const now = Math.max(0, Math.min(want, Number.isInteger(want) ? Math.floor(available) : available));
  return { now: round3(now), wait: round3(want - now) };
};

const round3 = (n: number) => Math.round(n * 1000) / 1000;
export const unitPrice = (l: ReturnableLine) => l.line_total / l.qty;
export const isFree = (l: ReturnableLine) => l.line_total === 0;

// Units of every row, per invoice line. `lines` are oldest invoice first, as the
// database gives them. Rows picked by hand take theirs first; the others then take
// what is left, from the oldest invoice on. Units the shop paid for go before free
// ones (₹0, a gift or scheme item): otherwise an older free unit would be taken
// first and the shop would get no credit for the one it paid for. short = units no invoice covers.
export function allocateReturn(rows: ReturnRow[], lines: ReturnableLine[]) {
  const left = new Map(lines.map((l) => [l.invoice_line_id, l.written_off ? 0 : round3(l.qty - l.returned)]));
  const out = new Map<string, { take: Map<string, number>; short: number }>();
  const grab = (id: string, want: number) => {
    const got = Math.max(0, Math.min(left.get(id) ?? 0, want));
    left.set(id, round3((left.get(id) ?? 0) - got));
    return got;
  };
  for (const r of rows.filter((x) => x.picks)) {
    const take = new Map<string, number>();
    let short = 0;
    for (const [id, want] of Object.entries(r.picks!)) {
      if (!(want > 0)) continue;
      const got = grab(id, want);
      if (got > 0) take.set(id, got);
      short = round3(short + want - got);
    }
    out.set(r.key, { take, short });
  }
  const paidFirst = [...lines.filter((l) => !isFree(l)), ...lines.filter(isFree)];
  for (const r of rows.filter((x) => !x.picks)) {
    const take = new Map<string, number>();
    let need = Math.max(0, r.qty || 0);
    for (const l of paidFirst) {
      if (need <= 0) break;
      if (l.product_id !== r.productId) continue;
      const got = grab(l.invoice_line_id, need);
      if (got > 0) take.set(l.invoice_line_id, got);
      need = round3(need - got);
    }
    out.set(r.key, { take, short: need });
  }
  return out;
}

// About what the credit note(s) will come to: whole rupees per invoice, like the
// database. The last return of an invoice can differ by its round-off.
export function estimateCredit(takes: Iterable<Map<string, number>>, lines: ReturnableLine[]) {
  const byId = new Map(lines.map((l) => [l.invoice_line_id, l]));
  const perInvoice = new Map<string, { invoiceNo: string; amount: number }>();
  for (const t of takes) {
    for (const [id, n] of t) {
      const l = byId.get(id);
      if (!l) continue;
      const cur = perInvoice.get(l.invoice_id) ?? { invoiceNo: l.invoice_no, amount: 0 };
      cur.amount += n * unitPrice(l);
      perInvoice.set(l.invoice_id, cur);
    }
  }
  const invoices = [...perInvoice.values()].map((i) => ({ ...i, amount: Math.round(i.amount) }));
  return { invoices, total: invoices.reduce((s, i) => s + i.amount, 0) };
}
