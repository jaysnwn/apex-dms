import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { time } from "@/lib/format";
import { todayIST } from "@/lib/gst";
import { periodFrom, shortDate } from "@/lib/periods";
import { Alert, PageHeader } from "@/components/ui";
import { CommandArea, Figures, PeriodFilter } from "./command-ui";
import { loadCommand, loadProgress } from "./data";
import { CommandView } from "./view";

export const metadata: Metadata = { title: "Command Center" };

// Sales & Collections Command Center: one period (the filter at the top) drives
// every figure. All totals are added up in the database (command_center, 0051).
export default async function CommandCenterPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireRole("super_admin", "manager");
  const sp = await searchParams;
  const today = todayIST();
  const period = periodFrom(sp, today);
  const fy = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) >= 4 ? 0 : 1);
  const fyYears = [fy, fy - 1, fy - 2, fy - 3];

  const { data, error } = await loadCommand(period.from, period.to);
  // targets as of the period's last day (or today, if the period runs on)
  const asOf = period.to < today ? period.to : today;
  const progress = data ? await loadProgress(data.salesmen.filter((r) => r.id && r.active).map((r) => r.id!), asOf) : new Map();

  return (
    <CommandArea>
      <PageHeader
        title="Sales & Collections Command Center"
        description={`${period.label} · ${period.from === period.to ? shortDate(period.from) : `${shortDate(period.from)} – ${shortDate(period.to)}`}`}
        actions={data ? <span className="self-end text-xs text-text-2">Updated {time(data.generated_at)}</span> : undefined}
      />
      <div className="mb-6">
        <PeriodFilter period={period} today={today} fyYears={fyYears} />
      </div>
      {error || !data ? (
        <Alert>{error ?? "Could not load the figures."}</Alert>
      ) : (
        <Figures>
          <CommandView data={data} period={period} today={today} progress={progress} />
        </Figures>
      )}
    </CommandArea>
  );
}
