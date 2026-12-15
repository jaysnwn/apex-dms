import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { time } from "@/lib/format";
import { todayIST } from "@/lib/gst";
import { periodFrom } from "@/lib/periods";
import { Alert } from "@/components/ui";
import { getBusinessSettings } from "@/lib/business";
import { activeSalesmen } from "../sales/data";
import { CommandTabs } from "./command-tabs";
import { CommandArea, Figures, PeriodBar } from "./command-ui";
import { loadCommand, loadHeldPayments, loadOfficeEntries, loadProgress } from "./data";
import { CommandView } from "./view";

export const metadata: Metadata = { title: "Sales & Collections" };

// Sales & Collections: one period (the bar at the top) drives every figure.
// All totals are added up in the database (command_center, 0052).
export default async function CommandCenterPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireRole("super_admin", "manager");
  const sp = await searchParams;
  const today = todayIST();
  const period = periodFrom(sp, today);

  const [{ data, error }, office, held, { data: salesmen }, settings] = await Promise.all([
    loadCommand(period.from, period.to),
    loadOfficeEntries(period.from, period.to),
    loadHeldPayments(period.from, period.to),
    activeSalesmen(),
    getBusinessSettings(),
  ]);
  // targets as of the period's last day (or today, if the period runs on)
  const asOf = period.to < today ? period.to : today;
  const progress = data ? await loadProgress(data.salesmen.filter((r) => r.id && r.active).map((r) => r.id!), asOf) : new Map();

  return (
    <CommandArea>
      <header className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-text sm:text-[28px]">Sales &amp; Collections</h1>
          {data && (
            <p className="mt-1 flex items-center gap-2 text-sm text-text-2">
              <span className="size-2 rounded-full bg-[var(--green-600)]" aria-hidden />Updated {time(data.generated_at)}
            </p>
          )}
        </div>
        <PeriodBar key={`${period.from}-${period.to}`} period={period} today={today} />
      </header>
      <CommandTabs supplyChain={settings.supplyChain} />
      {error || !data ? (
        <Alert>{error ?? "Could not load the figures."}</Alert>
      ) : (
        <Figures>
          <CommandView data={data} period={period} today={today} progress={progress} office={office} held={held} salesmen={salesmen} />
        </Figures>
      )}
    </CommandArea>
  );
}
