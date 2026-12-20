import Link from "next/link";
import { time } from "@/lib/format";
import { Building2, Clock, Eye } from "lucide-react";
import type { OfficeState } from "@/lib/office-actions";


// A Manager's reminder to check in at the office, and the view-only notice (0073).
export function OfficeBanner({ state, viewOnly }: { state: OfficeState | null; viewOnly: boolean }) {
  const show = !!state && state.required && state.status !== "out";
  if (!show && !viewOnly) return null;
  return (
    <div className="mb-4 flex flex-wrap gap-2">
      {show && (state.status === "in" ? (
        <Link href="/office" className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-[13px] text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100">
          <Clock className="size-4" aria-hidden />At work since {time(state.checkin_at)}{state.late ? " · Late" : ""} · Check out
        </Link>
      ) : (
        <Link href="/office" className="flex items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-[13px] font-medium text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100">
          <Building2 className="size-4" aria-hidden />Check in at the office with a selfie
        </Link>
      ))}
      {viewOnly && (
        <span className="flex items-center gap-1.5 rounded-xl bg-sunken px-3 py-2 text-[13px] text-text-2">
          <Eye className="size-4" aria-hidden />View only: you can see everything; changes are made by the Super Administrator
        </span>
      )}
    </div>
  );
}
