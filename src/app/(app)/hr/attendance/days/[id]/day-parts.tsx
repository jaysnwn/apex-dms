"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import { Button } from "@/components/ui";
import type { MapStop } from "@/components/route-map";
import { setSelfieAsPhoto } from "@/lib/office-actions";

const RouteMapView = dynamic(() => import("@/components/route-map").then((m) => m.RouteMapView), { ssr: false });

export function DayMap({ stops, towns }: { stops: MapStop[]; towns: { name: string; lat: number; lng: number }[] }) {
  return <RouteMapView stops={stops} towns={towns} height={360} />;
}

// Keep this selfie as his reference photo (never deleted).
export function PhotoButton({ employeeId, path }: { employeeId: string; path: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button variant="secondary" size="sm" disabled={pending} onClick={() => start(async () => {
      const r = await setSelfieAsPhoto(employeeId, path);
      if (r.error) toast.error(r.error);
      else { toast.success("Saved as his photo"); router.refresh(); }
    })}>Use the check-in selfie as his photo</Button>
  );
}
