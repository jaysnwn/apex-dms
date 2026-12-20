"use client";

import { time } from "@/lib/format";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui";
import { OfficeCheck } from "@/components/office-check";
import type { OfficeState } from "@/lib/office-actions";


export function OfficeSelf({ state }: { state: OfficeState | null }) {
  const router = useRouter();
  const [s, setS] = useState(state);
  if (!s) return null;
  const done = (n: OfficeState) => { setS(n); router.refresh(); };
  return (
    <Card className="mx-auto max-w-md p-5">
      {!s.places ? (
        <p className="text-sm text-text-2">The office location is not set yet. The Super Administrator adds it in HR → Attendance → Office places.</p>
      ) : s.status === "out" ? (
        <p className="text-sm text-text-2">You checked in at {time(s.checkin_at)} and out at {time(s.checkout_at)}. See you tomorrow.</p>
      ) : s.status === "in" ? (
        <>
          <h2 className="mb-1 font-semibold">At work since {time(s.checkin_at)}{s.late ? " · Late" : ""}</h2>
          <p className="mb-4 text-[13px] text-text-2">Leaving? Check out with a selfie.</p>
          <OfficeCheck action="out" onDone={done} />
        </>
      ) : (
        <>
          <h2 className="mb-1 font-semibold">Check in at the office</h2>
          <p className="mb-4 text-[13px] text-text-2">Only inside the office. After {s.late_after ?? "11:00"} it counts as late.</p>
          <OfficeCheck action="in" onDone={done} />
        </>
      )}
    </Card>
  );
}
