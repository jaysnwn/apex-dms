// Periods for the Command Center's date filter. Dates are plain "YYYY-MM-DD"
// strings in India time; weeks start on Monday; the financial year and its
// quarters start in April. Pure functions: usable on the server and in the browser.

export type PresetKey =
  | "today" | "yesterday" | "this_week" | "last_week" | "this_month" | "last_month"
  | "this_quarter" | "last_quarter" | "this_fy" | "last_fy";

export const PRESETS: { key: PresetKey; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "this_week", label: "This week" },
  { key: "last_week", label: "Last week" },
  { key: "this_month", label: "This month" },
  { key: "last_month", label: "Last month" },
  { key: "this_quarter", label: "This quarter" },
  { key: "last_quarter", label: "Last quarter" },
  { key: "this_fy", label: "This financial year" },
  { key: "last_fy", label: "Last financial year" },
];

export type Period = { from: string; to: string; label: string; preset: PresetKey | "custom" | "day" | "month" | "year" };

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const parts = (s: string) => s.split("-").map(Number) as [number, number, number];
export const addDaysIso = (s: string, n: number) => {
  const [y, m, d] = parts(s);
  return iso(y, m, d + n);
};
const monthEnd = (y: number, m: number) => iso(y, m + 1, 0);
const fyStartYear = (s: string) => {
  const [y, m] = parts(s);
  return m >= 4 ? y : y - 1;
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const fyLabel = (startYear: number) => `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
export function shortDate(s: string) {
  const [y, m, d] = parts(s);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
export function monthLabel(s: string) {
  const [y, m] = parts(s);
  return `${MONTHS[m - 1]} ${y}`;
}

export function presetRange(key: PresetKey, today: string): { from: string; to: string } {
  const [y, m] = parts(today);
  const dow = (new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7; // Monday = 0
  const weekStart = addDaysIso(today, -dow);
  const fy = fyStartYear(today);
  // FY quarter: Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar
  const qStartMonth = m >= 4 ? 4 + Math.floor((m - 4) / 3) * 3 : 1;
  const qStart = iso(y, qStartMonth, 1);
  switch (key) {
    case "today": return { from: today, to: today };
    case "yesterday": { const d = addDaysIso(today, -1); return { from: d, to: d }; }
    case "this_week": return { from: weekStart, to: today };
    case "last_week": return { from: addDaysIso(weekStart, -7), to: addDaysIso(weekStart, -1) };
    case "this_month": return { from: iso(y, m, 1), to: today };
    case "last_month": return { from: iso(y, m - 1, 1), to: monthEnd(y, m - 1) };
    case "this_quarter": return { from: qStart, to: today };
    case "last_quarter": { const e = addDaysIso(qStart, -1); const [ey, em] = parts(e); return { from: iso(ey, em - 2, 1), to: e }; }
    case "this_fy": return { from: iso(fy, 4, 1), to: today };
    case "last_fy": return { from: iso(fy - 1, 4, 1), to: iso(fy, 3, 31) };
  }
}

const isDate = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));

// Reads the filter from the address: ?p=<preset> | ?day=YYYY-MM-DD | ?month=YYYY-MM |
// ?year=<FY start year> | ?from=…&to=…. Anything else falls back to this month.
export function periodFrom(sp: Record<string, string | undefined>, today: string): Period {
  if (isDate(sp.from) && isDate(sp.to) && sp.from! <= sp.to!) {
    return { from: sp.from!, to: sp.to!, preset: "custom", label: `${shortDate(sp.from!)} – ${shortDate(sp.to!)}` };
  }
  if (isDate(sp.day)) return { from: sp.day!, to: sp.day!, preset: "day", label: shortDate(sp.day!) };
  if (sp.month && /^\d{4}-\d{2}$/.test(sp.month)) {
    const [y, m] = sp.month.split("-").map(Number);
    if (m >= 1 && m <= 12) return { from: iso(y, m, 1), to: monthEnd(y, m), preset: "month", label: monthLabel(iso(y, m, 1)) };
  }
  if (sp.year && /^\d{4}$/.test(sp.year)) {
    const y = Number(sp.year);
    return { from: iso(y, 4, 1), to: iso(y + 1, 3, 31), preset: "year", label: fyLabel(y) };
  }
  const key = (PRESETS.find((p) => p.key === sp.p)?.key ?? "this_month") as PresetKey;
  const r = presetRange(key, today);
  return { ...r, preset: key, label: PRESETS.find((p) => p.key === key)!.label };
}

// The filter as a query string, to carry it to the salesman pages and back.
export function periodQuery(p: Period): string {
  if (p.preset === "custom") return `from=${p.from}&to=${p.to}`;
  if (p.preset === "day") return `day=${p.from}`;
  if (p.preset === "month") return `month=${p.from.slice(0, 7)}`;
  if (p.preset === "year") return `year=${p.from.slice(0, 4)}`;
  return `p=${p.preset}`;
}

// The previous period of the same length, in words.
export function previousLabel(p: Period): string {
  const map: Partial<Record<Period["preset"], string>> = {
    today: "yesterday", yesterday: "the day before", this_week: "the same days last week", last_week: "the week before",
    this_month: "the same days before", last_month: "the month before", day: "the day before",
  };
  return map[p.preset] ?? "the period before";
}

// Buckets for the trend chart: one point a day, a week (Monday) or a month.
export type Grain = "day" | "week" | "month";
export function bucketKey(d: string, g: Grain): string {
  if (g === "day") return d;
  if (g === "month") return d.slice(0, 7) + "-01";
  const dow = (new Date(d + "T00:00:00Z").getUTCDay() + 6) % 7;
  return addDaysIso(d, -dow);
}
export function bucketLabel(k: string, g: Grain): string {
  const [y, m, d] = parts(k);
  if (g === "month") return `${MONTHS[m - 1]} ${String(y).slice(2)}`;
  return `${d} ${MONTHS[m - 1]}`;
}
// "1–6 Dec", or "29 Dec – 3 Jan" across a month end.
export function weekLabel(first: string, last: string): string {
  const [, fm, fd] = parts(first);
  const [, lm, ld] = parts(last);
  if (first === last) return `${fd} ${MONTHS[fm - 1]}`;
  return fm === lm ? `${fd}–${ld} ${MONTHS[lm - 1]}` : `${fd} ${MONTHS[fm - 1]} – ${ld} ${MONTHS[lm - 1]}`;
}
export function defaultGrain(days: number): Grain {
  return days <= 45 ? "day" : days <= 190 ? "week" : "month";
}

// The page heading: the period's name, then its dates unless the name already is them.
export function periodHeading(p: Period): string {
  if (p.preset === "custom" || p.preset === "day") return p.label;
  return `${p.label} · ${p.from === p.to ? shortDate(p.from) : `${shortDate(p.from)} – ${shortDate(p.to)}`}`;
}

// Target bar names: "Today's" while the period runs on, the day itself for a past period.
export function targetLabels(asOf: string, today: string) {
  const live = asOf === today;
  const day = live ? "Today's" : shortDate(asOf).slice(0, -5);
  const week = live ? "This week's" : "That week's";
  const month = live ? "This month's" : `${monthLabel(asOf)}`;
  return {
    daySales: live ? `${day} sales` : `Sales on ${day}`, weekSales: `${week} sales`, monthSales: `${month} sales`,
    dayColl: live ? `${day} collection` : `Collection on ${day}`, weekColl: `${week} collection`, monthColl: `${month} collection`,
  };
}

// ---------------------------------------------------------------------------
// Today / Week / Month / Year with back and forward arrows (Command Center).
// The current day, week, month or financial year uses its preset, so it ends
// today and is compared with the same days before; earlier ones use dates.
// ---------------------------------------------------------------------------
export type Mode = "day" | "week" | "month" | "year";

const weekStartOf = (d: string) => addDaysIso(d, -((new Date(d + "T00:00:00Z").getUTCDay() + 6) % 7));

export function periodMode(p: Period): Mode | null {
  switch (p.preset) {
    case "today": case "yesterday": case "day": return "day";
    case "this_week": case "last_week": return "week";
    case "this_month": case "last_month": case "month": return "month";
    case "this_fy": case "last_fy": case "year": return "year";
    case "custom": {
      if (p.from === weekStartOf(p.from) && p.to === addDaysIso(p.from, 6)) return "week";
      return null;
    }
    default: return null;
  }
}

// The address of the day, week, month or year that holds `anchor`.
export function modeQuery(mode: Mode, anchor: string, today: string): string {
  if (mode === "day") return anchor === today ? "p=today" : `day=${anchor}`;
  if (mode === "week") {
    const ws = weekStartOf(anchor);
    return ws === weekStartOf(today) ? "p=this_week" : `from=${ws}&to=${addDaysIso(ws, 6)}`;
  }
  if (mode === "month") return anchor.slice(0, 7) === today.slice(0, 7) ? "p=this_month" : `month=${anchor.slice(0, 7)}`;
  const fy = fyStartYear(anchor);
  return fy === fyStartYear(today) ? "p=this_fy" : `year=${fy}`;
}

// The period before (-1) or after (+1); null when it would start after today.
export function stepQuery(p: Period, dir: -1 | 1, today: string): string | null {
  const mode = periodMode(p);
  if (!mode) return null;
  const [y, m] = parts(p.from);
  const anchor =
    mode === "day" ? addDaysIso(p.from, dir)
    : mode === "week" ? addDaysIso(weekStartOf(p.from), 7 * dir)
    : mode === "month" ? iso(y, m + dir, 1)
    : iso(fyStartYear(p.from) + dir, 4, 1);
  if (anchor > today) return null;
  return modeQuery(mode, anchor, today);
}

// What the arrows show: "11 Dec 2026", "7–13 Dec 2026", "December 2026", "FY 2026-27".
const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function navLabel(p: Period): string {
  const mode = periodMode(p);
  const [y, m] = parts(p.from);
  if (mode === "day") return shortDate(p.from);
  if (mode === "week") {
    const end = addDaysIso(weekStartOf(p.from), 6);
    return `${weekLabel(weekStartOf(p.from), end)} ${end.slice(0, 4)}`;
  }
  if (mode === "month") return `${LONG_MONTHS[m - 1]} ${y}`;
  if (mode === "year") return fyLabel(fyStartYear(p.from));
  return p.label;
}

// The badge beside a total: "vs Nov", "vs last week", "vs the day before".
export function compareLabel(p: Period, prevFrom: string): string {
  const mode = periodMode(p);
  if (mode === "day") return "vs the day before";
  if (mode === "week") return "vs the week before";
  if (mode === "month") return `vs ${MONTHS[parts(prevFrom)[1] - 1]}`;
  if (mode === "year") return "vs the year before";
  return "vs the period before";
}
