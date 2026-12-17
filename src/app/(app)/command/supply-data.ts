import "server-only";
import { createClient } from "@/lib/supabase/server";
import { addDays } from "@/lib/gst";
import { fetchAll } from "@/lib/reports";

// Supply chain figures for the Command Center. Flows follow the period;
// "now" figures (pipeline, stock, payables, alerts) are as of today.
// Everything is read with the person's own access (office only).

const OPEN_PO = ["approved", "ordered", "in_production", "ready", "partly_received"];
const ON_WAY = ["planned", "in_transit", "at_port", "cleared"];

export type SupplyCommand = Awaited<ReturnType<typeof loadSupplyCommand>>;

export async function loadSupplyCommand(from: string, to: string, today: string) {
  const supabase = await createClient();
  type Rec = Record<string, unknown>;
  const all = <T extends Rec>(make: () => unknown) => fetchAll<T>(make as Parameters<typeof fetchAll>[0]);
  const [orders, lines, ships, shipLines, costs, receipts, batches, stock, bills, pays, allocs, { data: suppliers }, pkgProjects, pkgPieces, pkgSamples, packJobs, transit, noFreight] = await Promise.all([
    all<{ id: string; po_no: string; status: string; supplier_id: string; order_date: string; approved_at: string | null; expected_arrival: string | null; currency: string; exchange_rate: number | null; total_inr: number }>(
      () => supabase.from("supply_orders").select("id, po_no, status, supplier_id, order_date, approved_at, expected_arrival, currency, exchange_rate, total_inr").order("id")),
    all<{ id: string; order_id: string; qty: number; received_qty: number; short_qty: number; unit_price: number }>(
      () => supabase.from("supply_order_lines").select("id, order_id, qty, received_qty, short_qty, unit_price").order("id")),
    all<{ id: string; shipment_no: string; mode: string; status: string; origin_port: string | null; destination_port: string | null; eta: string | null; shipped_on: string | null; delivered_on: string | null; costs_final: boolean }>(
      () => supabase.from("shipments").select("id, shipment_no, mode, status, origin_port, destination_port, eta, shipped_on, delivered_on, costs_final").order("id")),
    all<{ shipment_id: string; order_line_id: string; qty: number }>(() => supabase.from("shipment_lines").select("shipment_id, order_line_id, qty").order("id")),
    all<{ shipment_id: string; amount_inr: number; basis: string | null; is_estimate: boolean }>(() => supabase.from("shipment_costs").select("shipment_id, amount_inr, basis, is_estimate").order("id")),
    all<{ id: string; order_id: string; received_on: string; shipment_id: string | null; goods_receipt_lines: unknown }>(
      () => supabase.from("goods_receipts").select("id, order_id, received_on, shipment_id, goods_receipt_lines(received_qty, damaged_qty, short_qty, accepted_qty, rejected_qty, qc_status, qc_at, batch_id)").order("id")),
    all<{ id: string; unit_cost: number }>(() => supabase.from("stock_batches").select("id, unit_cost").order("id")),
    all<{ purpose: string | null; qty: number; unit_cost: number }>(() => supabase.from("batch_stock").select("purpose, qty, unit_cost").order("batch_id").order("warehouse_id")),
    all<{ bill_id: string; bill_no: string; supplier_id: string; bill_date: string; due_date: string; currency: string; amount_inr: number; balance_fc: number; balance_inr: number; status: string }>(
      () => supabase.from("supply_bill_balances").select("bill_id, bill_no, supplier_id, bill_date, due_date, currency, amount_inr, balance_fc, balance_inr, status").order("bill_id")),
    all<{ payment_id: string; supplier_id: string; payment_date: string; currency: string; amount_inr: number; unallocated_fc: number; status: string }>(
      () => supabase.from("supply_payment_balances").select("payment_id, supplier_id, payment_date, currency, amount_inr, unallocated_fc, status").order("payment_id")),
    all<{ fx_diff: number; supply_payments: unknown }>(() => supabase.from("supply_payment_allocations").select("fx_diff, supply_payments!inner(payment_date, status)").order("id")),
    supabase.from("suppliers").select("id, name"),
    all<{ id: string; project_no: string; name: string; status: string; target_date: string | null }>(
      () => supabase.from("packaging_projects").select("id, project_no, name, status, target_date").order("id")),
    all<{ item_id: string; project_id: string; stage: string }>(() => supabase.from("packaging_item_status").select("item_id, project_id, stage").order("item_id")),
    all<{ id: string; item_id: string; status: string }>(() => supabase.from("packaging_samples").select("id, item_id, status").eq("status", "pending").order("id")),
    all<{ id: string; packed_on: string; qty: number; unit_cost: number; labour_per_unit: number; status: string }>(
      () => supabase.from("packing_jobs").select("id, packed_on, qty, unit_cost, labour_per_unit, status").eq("status", "done").order("id")),
    all<{ transfer_id: string; transfer_no: string; sent_on: string; qty: number; value: number }>(
      () => supabase.from("stock_in_transit").select("transfer_id, transfer_no, sent_on, qty, value").order("transfer_id")),
    all<{ id: string }>(() => supabase.from("stock_transfers").select("id").eq("status", "received").eq("freight_inr", 0).order("id")),
  ]);

  const sName = new Map((suppliers ?? []).map((s) => [s.id as string, s.name as string]));
  const inPeriod = (d: string | null | undefined) => !!d && d >= from && d <= to;
  const day = (ts: string | null | undefined) => (ts ? ts.slice(0, 10) : null);
  const n = (v: unknown) => Number(v ?? 0);
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const rate = (orderId: string) => {
    const o = orderById.get(orderId);
    return !o ? 0 : o.currency === "INR" ? 1 : n(o.exchange_rate);
  };
  const unitCost = new Map(batches.map((b) => [b.id, n(b.unit_cost)]));

  // ---- Period flows ----
  const ordered = orders.filter((o) => OPEN_PO.concat(["received", "closed"]).includes(o.status) && inPeriod(day(o.approved_at) ?? o.order_date));
  const recLines = receipts.filter((r) => inPeriod(r.received_on))
    .flatMap((r) => ((r.goods_receipt_lines as unknown as { received_qty: number; damaged_qty: number; short_qty: number; batch_id: string | null }[]) ?? []));
  const received = {
    units: recLines.reduce((t, l) => t + n(l.received_qty), 0),
    damaged: recLines.reduce((t, l) => t + n(l.damaged_qty), 0),
    short: recLines.reduce((t, l) => t + n(l.short_qty), 0),
    value: recLines.reduce((t, l) => t + n(l.received_qty) * (l.batch_id ? unitCost.get(l.batch_id) ?? 0 : 0), 0),
    receipts: receipts.filter((r) => inPeriod(r.received_on)).length,
  };
  const qcLines = receipts.flatMap((r) => ((r.goods_receipt_lines as unknown as { accepted_qty: number; rejected_qty: number; qc_status: string; qc_at: string | null }[]) ?? []))
    .filter((l) => l.qc_status === "done" && inPeriod(day(l.qc_at)));
  const qc = {
    passed: qcLines.reduce((t, l) => t + n(l.accepted_qty), 0),
    rejected: qcLines.reduce((t, l) => t + n(l.rejected_qty), 0),
  };

  // Goods value per shipment (PO price x the PO's frozen rate) and its spread costs.
  const lineById = new Map(lines.map((l) => [l.id, l]));
  const goodsOf = new Map<string, number>();
  for (const sl of shipLines) {
    const l = lineById.get(sl.order_line_id);
    if (l) goodsOf.set(sl.shipment_id, (goodsOf.get(sl.shipment_id) ?? 0) + n(sl.qty) * n(l.unit_price) * rate(l.order_id));
  }
  const costOf = new Map<string, number>();
  const estimatesOn = new Set<string>();
  for (const c of costs) {
    if (!c.basis) continue;
    costOf.set(c.shipment_id, (costOf.get(c.shipment_id) ?? 0) + n(c.amount_inr));
    if (c.is_estimate) estimatesOn.add(c.shipment_id);
  }
  const deliveredInPeriod = ships.filter((s) => s.status === "delivered" && inPeriod(s.delivered_on));
  const landed = {
    shipments: deliveredInPeriod.length,
    goods: deliveredInPeriod.reduce((t, s) => t + (goodsOf.get(s.id) ?? 0), 0),
    costs: deliveredInPeriod.reduce((t, s) => t + (costOf.get(s.id) ?? 0), 0),
  };

  const paidRows = pays.filter((p) => p.status === "paid" && inPeriod(p.payment_date));
  const fxRows = allocs.filter((a) => {
    const p = a.supply_payments as unknown as { payment_date: string; status: string };
    return p.status === "paid" && inPeriod(p.payment_date);
  });
  const money = {
    paid: paidRows.reduce((t, p) => t + n(p.amount_inr), 0),
    payments: paidRows.length,
    billed: bills.filter((b) => b.status === "open" && inPeriod(b.bill_date)).reduce((t, b) => t + n(b.amount_inr), 0),
    fx: fxRows.reduce((t, a) => t + n(a.fx_diff), 0),
  };

  // ---- Now ----
  const stages = ["pending_approval", "approved", "ordered", "in_production", "ready", "partly_received"] as const;
  const pipeline = stages.map((st) => {
    const os = orders.filter((o) => o.status === st);
    return { status: st, count: os.length, value: os.reduce((t, o) => t + n(o.total_inr), 0) };
  });
  const openOrderIds = new Set(orders.filter((o) => OPEN_PO.includes(o.status)).map((o) => o.id));
  const toCome = lines.filter((l) => openOrderIds.has(l.order_id))
    .reduce((t, l) => t + Math.max(0, n(l.qty) - n(l.received_qty) - n(l.short_qty)) * n(l.unit_price) * rate(l.order_id), 0);

  const onWay = ships.filter((s) => ON_WAY.includes(s.status))
    .map((s) => ({ id: s.id, no: s.shipment_no, mode: s.mode, status: s.status, route: [s.origin_port, s.destination_port].filter(Boolean).join(" → "), eta: s.eta, late: !!s.eta && s.eta < today, goods: goodsOf.get(s.id) ?? 0 }))
    .sort((a, b) => (a.eta ?? "9999").localeCompare(b.eta ?? "9999"));
  const costsOpen = ships.filter((s) => s.status === "delivered" && !s.costs_final)
    .map((s) => ({ id: s.id, no: s.shipment_no, estimates: estimatesOn.has(s.id) }));

  const pendingQc = receipts.flatMap((r) => ((r.goods_receipt_lines as unknown as { received_qty: number; damaged_qty: number; qc_status: string }[]) ?? [])
    .filter((l) => l.qc_status === "pending").map((l) => ({ units: n(l.received_qty) - n(l.damaged_qty), since: r.received_on })));
  const qcWaiting = pendingQc.reduce((t, l) => t + l.units, 0);
  const qcOld = pendingQc.filter((l) => l.since < addDays(today, -2)).length;

  const area = (p: string | null) => (p === "qc_hold" || p === "receiving" ? "qc" : p === "production" ? "packing" : p === "rejected" ? "rejected" : "saleable");
  const stockBy: Record<string, { units: number; value: number }> = { qc: { units: 0, value: 0 }, packing: { units: 0, value: 0 }, saleable: { units: 0, value: 0 }, rejected: { units: 0, value: 0 } };
  for (const s of stock) {
    const a = stockBy[area(s.purpose)];
    a.units += n(s.qty); a.value += n(s.qty) * n(s.unit_cost);
  }

  const openBills = bills.filter((b) => b.status === "open" && n(b.balance_fc) > 0);
  const payables = {
    toPay: openBills.reduce((t, b) => t + n(b.balance_inr), 0),
    overdue: openBills.filter((b) => b.due_date < today).reduce((t, b) => t + n(b.balance_inr), 0),
    dueWeek: openBills.filter((b) => b.due_date >= today && b.due_date <= addDays(today, 7)).reduce((t, b) => t + n(b.balance_inr), 0),
    advances: Object.entries(pays.filter((p) => p.status === "paid" && n(p.unallocated_fc) > 0)
      .reduce<Record<string, number>>((m, p) => ({ ...m, [p.currency]: (m[p.currency] ?? 0) + n(p.unallocated_fc) }), {})),
    bySupplier: [...openBills.reduce((m, b) => {
      const cur = m.get(b.supplier_id) ?? { name: sName.get(b.supplier_id) ?? "—", owed: 0, overdue: 0 };
      cur.owed += n(b.balance_inr); if (b.due_date < today) cur.overdue += n(b.balance_inr);
      return m.set(b.supplier_id, cur);
    }, new Map<string, { name: string; owed: number; overdue: number }>()).values()].sort((a, b) => b.owed - a.owed).slice(0, 6),
  };

  // Supplier performance over the period's receipts.
  const perf = new Map<string, { name: string; orders: Set<string>; units: number; damaged: number; rejected: number; checked: number; onTime: number; receipts: number }>();
  for (const r of receipts.filter((x) => inPeriod(x.received_on))) {
    const o = orderById.get(r.order_id);
    if (!o) continue;
    const cur = perf.get(o.supplier_id) ?? { name: sName.get(o.supplier_id) ?? "—", orders: new Set<string>(), units: 0, damaged: 0, rejected: 0, checked: 0, onTime: 0, receipts: 0 };
    cur.orders.add(o.id); cur.receipts += 1;
    if (!o.expected_arrival || r.received_on <= o.expected_arrival) cur.onTime += 1;
    for (const l of (r.goods_receipt_lines as unknown as { received_qty: number; damaged_qty: number; accepted_qty: number; rejected_qty: number; qc_status: string }[]) ?? []) {
      cur.units += n(l.received_qty); cur.damaged += n(l.damaged_qty);
      if (l.qc_status === "done") { cur.rejected += n(l.rejected_qty); cur.checked += n(l.accepted_qty) + n(l.rejected_qty); }
    }
    perf.set(o.supplier_id, cur);
  }

  // Packaging development (0063): pieces of active projects by stage.
  const activeProjects = pkgProjects.filter((p) => p.status === "active");
  const activeIds = new Set(activeProjects.map((p) => p.id));
  const livePieces = pkgPieces.filter((x) => activeIds.has(x.project_id) && x.stage !== "dropped");
  const byStage: Record<string, number> = {};
  for (const x of livePieces) byStage[x.stage] = (byStage[x.stage] ?? 0) + 1;
  const pendingProject = new Set(livePieces.filter((x) => x.stage !== "ordered").map((x) => x.project_id));
  const pkgLate = activeProjects.filter((p) => p.target_date && p.target_date < today && pendingProject.has(p.id));
  const livePieceIds = new Set(livePieces.map((x) => x.item_id));
  const packaging = {
    projects: activeProjects.length,
    pieces: livePieces.length,
    byStage,
    samplesPending: pkgSamples.filter((x) => livePieceIds.has(x.item_id)).length,
    late: pkgLate.map((p) => ({ id: p.id, name: p.name, date: p.target_date! })),
  };

  // Packing at the packing warehouse and stock on the road (0064).
  const packedIn = packJobs.filter((j) => j.packed_on >= from && j.packed_on <= to);
  const packing = {
    jobs: packedIn.length,
    units: packedIn.reduce((t, j) => t + n(j.qty), 0),
    value: packedIn.reduce((t, j) => t + n(j.qty) * n(j.unit_cost), 0),
    labour: packedIn.reduce((t, j) => t + n(j.qty) * n(j.labour_per_unit), 0),
  };
  const trips = new Map<string, { no: string; sent: string; units: number; value: number }>();
  for (const r of transit) {
    const cur = trips.get(r.transfer_id) ?? { no: r.transfer_no, sent: r.sent_on, units: 0, value: 0 };
    trips.set(r.transfer_id, { ...cur, units: cur.units + n(r.qty), value: cur.value + n(r.value) });
  }
  const onRoad = { trips: trips.size, units: [...trips.values()].reduce((t, x) => t + x.units, 0), value: [...trips.values()].reduce((t, x) => t + x.value, 0) };
  const roadOld = [...trips.values()].filter((x) => x.sent < addDays(today, -5)).length;

  // Alerts and the next two weeks.
  const lateOrders = orders.filter((o) => OPEN_PO.includes(o.status) && o.expected_arrival && o.expected_arrival < today);
  const alerts = [
    { key: "approve", count: pipeline[0].count, label: "purchase orders waiting for approval", href: "/supply/orders" },
    { key: "late-ship", count: onWay.filter((s) => s.late).length, label: "shipments past their ETA", href: "/supply/shipments" },
    { key: "late-po", count: lateOrders.length, label: "purchase orders past their arrival date", href: "/supply/orders" },
    { key: "qc", count: qcOld, label: "receipt lines waiting for QC more than 2 days", href: "/supply/receiving" },
    { key: "costs", count: costsOpen.length, label: "delivered shipments with costs not final", href: "/supply/shipments?view=costs" },
    { key: "overdue", count: openBills.filter((b) => b.due_date < today).length, label: "supplier bills overdue", href: "/supply/money" },
    { key: "pkg-review", count: byStage.in_review ?? 0, label: "packaging designs waiting for approval", href: "/supply/packaging?view=review" },
    { key: "pkg-sample", count: packaging.samplesPending, label: "packaging proofs or samples being checked", href: "/supply/packaging" },
    { key: "pkg-late", count: pkgLate.length, label: "packaging projects past their date", href: "/supply/packaging" },
    { key: "road", count: roadOld, label: "transfers on the road more than 5 days", href: "/supply/transfers" },
    { key: "freight", count: noFreight.length, label: "received transfers without freight (cost price is short)", href: "/supply/transfers?view=no_freight" },
  ].filter((a) => a.count > 0);

  const horizon = addDays(today, 14);
  const upcoming = [
    ...onWay.filter((s) => s.eta && s.eta >= today && s.eta <= horizon).map((s) => ({ date: s.eta!, kind: "Arrives", text: `${s.no}${s.route ? ` · ${s.route}` : ""}`, href: `/supply/shipments/${s.id}` })),
    ...openBills.filter((b) => b.due_date >= today && b.due_date <= horizon).map((b) => ({ date: b.due_date, kind: "Bill due", text: `${b.bill_no} · ${sName.get(b.supplier_id) ?? ""}`, href: `/supply/money/bills/${b.bill_id}`, amount: n(b.balance_inr) })),
    ...orders.filter((o) => OPEN_PO.includes(o.status) && o.expected_arrival && o.expected_arrival >= today && o.expected_arrival <= horizon)
      .map((o) => ({ date: o.expected_arrival!, kind: "PO expected", text: `${o.po_no} · ${sName.get(o.supplier_id) ?? ""}`, href: `/supply/orders/${o.id}` })),
    ...activeProjects.filter((p) => p.target_date && p.target_date >= today && p.target_date <= horizon && pendingProject.has(p.id))
      .map((p) => ({ date: p.target_date!, kind: "Packaging due", text: `${p.name} · ${p.project_no}`, href: `/supply/packaging/${p.id}` })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  return {
    period: {
      ordered: { count: ordered.length, value: ordered.reduce((t, o) => t + n(o.total_inr), 0) },
      received, qc, landed, money, packing,
    },
    now: { pipeline, toCome, onWay, costsOpen, qcWaiting, stockBy, payables, packaging, onRoad },
    suppliers: [...perf.values()].map((p) => ({ ...p, orders: p.orders.size })).sort((a, b) => b.units - a.units),
    alerts, upcoming,
  };
}
