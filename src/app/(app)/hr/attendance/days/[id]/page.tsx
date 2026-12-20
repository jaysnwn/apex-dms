import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayIST } from "@/lib/gst";
import { privateMediaLinks } from "@/lib/media";
import { Badge, Card, PageHeader } from "@/components/ui";
import { hoursText, istTime, minutesBetween } from "@/lib/office-days";
import { DayActions } from "../day-actions";
import { DayMap, PhotoButton } from "./day-parts";

export const metadata: Metadata = { title: "Day" };

// One person's day: selfies beside his photo, office in → shops → office out on a map (0073).
export default async function OfficeDayPage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole("super_admin", "manager");
  const { id } = await params;
  const sb = await createClient();
  const { data: d } = await sb.from("office_days").select("*").eq("id", id).maybeSingle();
  if (!d) notFound();
  const dayStart = `${d.day}T00:00:00+05:30`;
  const dayEnd = new Date(new Date(`${d.day}T00:00:00+05:30`).getTime() + 86400000).toISOString();
  const [{ data: prof }, { data: emp }, { data: visits }, { count: pings }, { data: places }, { data: viewOnly }] = await Promise.all([
    sb.from("profiles").select("full_name").eq("id", d.user_id).maybeSingle(),
    sb.from("hr_employees").select("id, photo_path").eq("user_id", d.user_id).is("exit_date", null).maybeSingle(),
    sb.from("visits").select("id, checkin_at, checkout_at, latitude, longitude, checkout_latitude, checkout_longitude, distance_m, geo_status, remarks, retailers(shop_name, billing_city, latitude, longitude)")
      .eq("salesman_id", d.user_id).gte("checkin_at", dayStart).lt("checkin_at", dayEnd).order("checkin_at"),
    sb.from("salesman_locations").select("id", { count: "exact", head: true }).eq("salesman_id", d.user_id).eq("source", "ping")
      .gte("recorded_at", d.checkin_at ?? dayStart).lte("recorded_at", d.checkout_at ?? dayEnd),
    sb.from("attendance_places").select("id, name"),
    sb.rpc("is_view_only"),
  ]);
  const name = (prof?.full_name as string) || "—";
  const placeName = new Map((places ?? []).map((p) => [p.id as string, p.name as string]));
  const links = privateMediaLinks("attendance-selfies", [d.checkin_selfie, d.checkout_selfie, emp?.photo_path]);
  const pic = (p: string | null | undefined) => (p ? links.get(p) ?? null : null);
  type V = { id: string; checkin_at: string; checkout_at: string | null; latitude: number | null; longitude: number | null; checkout_latitude: number | null;
    checkout_longitude: number | null; distance_m: number | null; geo_status: string | null; remarks: string | null;
    retailers: { shop_name: string; billing_city: string | null; latitude: number | null; longitude: number | null } | null };
  const vs = (visits ?? []) as unknown as V[];
  const today = todayIST();

  const stops: { id: string; label: string; n: number; lat: number; lng: number; state: "here" | "done" | "none" }[] = [];
  if (d.checkin_latitude != null) stops.push({ id: "in", label: `Office in · ${istTime(d.checkin_at)}`, n: 1, lat: Number(d.checkin_latitude), lng: Number(d.checkin_longitude), state: "here" });
  for (const v of vs) {
    const lat = v.latitude ?? v.retailers?.latitude, lng = v.longitude ?? v.retailers?.longitude;
    if (lat != null && lng != null) stops.push({ id: v.id, label: `${v.retailers?.shop_name ?? "Shop"} · ${istTime(v.checkin_at)}`, n: stops.length + 1, lat: Number(lat), lng: Number(lng), state: "done" });
  }
  if (d.checkout_latitude != null) stops.push({ id: "out", label: `Office out · ${istTime(d.checkout_at)}`, n: stops.length + 1, lat: Number(d.checkout_latitude), lng: Number(d.checkout_longitude), state: "none" });
  const shopsSaved = vs.filter((v) => v.retailers?.latitude != null).map((v) => ({ name: `${v.retailers!.shop_name} (saved location)`, lat: Number(v.retailers!.latitude), lng: Number(v.retailers!.longitude) }));
  const shopMinutes = vs.reduce((t, v) => t + minutesBetween(v.checkin_at, v.checkout_at), 0);
  const worked = d.status === "out" ? minutesBetween(d.checkin_at, d.checkout_at) : d.status === "in" ? minutesBetween(d.checkin_at, new Date().toISOString()) : 0;

  return (
    <>
      <PageHeader title={name} description={new Date(d.day + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}
        actions={viewOnly !== true ? <DayActions id={d.id} userId={d.user_id} name={name} status={d.status} isToday={d.day === today} checkinAt={d.checkin_at} /> : undefined} />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={d.status === "in" ? "Checked in (so far)" : "Checked in"} value={hoursText(worked)} />
        <Stat label="In shops" value={`${vs.length} · ${hoursText(shopMinutes)}`} />
        <Stat label="Km (approx.)" value={d.km != null ? String(d.km) : "—"} />
        <Stat label="Positions recorded" value={String(pings ?? 0)} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <section className="space-y-6">
          <Card className="p-4">
            <h2 className="mb-3 text-lg font-semibold">The day on the map</h2>
            {stops.length ? <DayMap stops={stops} towns={shopsSaved} /> : <p className="text-sm text-text-2">No locations recorded.</p>}
            <p className="mt-2 text-xs text-text-3">Numbers are the order of the day. Small circles are the shops&apos; saved locations. Lines join the points in order; they are not the road taken.</p>
          </Card>
          <Card>
            <h2 className="px-4 pt-4 pb-2 text-lg font-semibold">Timeline</h2>
            <ul className="divide-y divide-slate-100 text-sm">
              <li className="px-4 py-2.5">
                <span className="font-medium">{istTime(d.checkin_at)} · {d.start_mode === "office" ? "Checked in at the office" : d.start_mode === "admin" ? "Day started by the office" : "Started from the field"}</span>
                <span className="block text-text-2">
                  {d.start_mode === "office" ? `${placeName.get(d.checkin_place_id ?? "") ?? "Office"} · ${d.checkin_distance_m ?? "?"} m from the office point` : d.field_reason}
                  {d.checkin_accuracy_m ? ` · GPS ±${Math.round(Number(d.checkin_accuracy_m))} m` : ""}
                </span>
                <span className="mt-1 flex gap-1">{d.late && <Badge tone="amber">Late</Badge>}{d.status === "pending" && <Badge tone="amber">Waiting for approval</Badge>}{d.status === "refused" && <Badge tone="red">Refused</Badge>}</span>
              </li>
              {vs.map((v) => (
                <li key={v.id} className="px-4 py-2.5">
                  <span className="font-medium">{istTime(v.checkin_at)}–{istTime(v.checkout_at)} · {v.retailers?.shop_name ?? "Shop"}</span>
                  <span className="block text-text-2">
                    {v.retailers?.billing_city ?? ""}{v.distance_m != null ? ` · checked in ${Math.round(Number(v.distance_m))} m from the shop's saved location` : v.retailers?.latitude == null ? " · shop has no saved location" : ""}
                    {v.remarks ? ` · ${v.remarks}` : ""}
                  </span>
                  {v.geo_status === "outside" && <Badge tone="amber">Away from the shop</Badge>}
                </li>
              ))}
              <li className="px-4 py-2.5">
                {d.status === "out" ? (
                  <>
                    <span className="font-medium">{istTime(d.checkout_at)} · {d.checkout_by && d.checkout_by !== d.user_id ? "Checked out by the office" : d.checkout_outside ? "Checked out outside the office" : "Checked out at the office"}</span>
                    <span className="block text-text-2">{d.checkout_reason ?? (d.checkout_place_id ? `${placeName.get(d.checkout_place_id) ?? "Office"} · ${d.checkout_distance_m} m` : "")}</span>
                  </>
                ) : <span className="text-text-2">{d.status === "in" ? (d.day < today ? "Not checked out" : "Still at work") : "—"}</span>}
                {d.reopened_at && <span className="block text-xs text-text-3">Reopened {istTime(d.reopened_at)}: {d.reopen_reason}</span>}
              </li>
            </ul>
          </Card>
        </section>

        <Card className="self-start p-5">
          <h2 className="mb-1 font-semibold">Selfies</h2>
          <p className="mb-4 text-[13px] text-text-2">Beside his photo, to see it is him. Selfies are deleted after a week.</p>
          <div className="grid grid-cols-3 gap-2 text-center text-xs text-text-2">
            <Photo url={pic(emp?.photo_path)} label="His photo" />
            <Photo url={pic(d.checkin_selfie)} label={`In ${istTime(d.checkin_at)}`} />
            <Photo url={pic(d.checkout_selfie)} label={d.checkout_at ? `Out ${istTime(d.checkout_at)}` : "Out"} />
          </div>
          {emp && viewOnly !== true && d.checkin_selfie && emp.photo_path !== d.checkin_selfie && (
            <div className="mt-4"><PhotoButton employeeId={emp.id as string} path={d.checkin_selfie} /></div>
          )}
          {!emp && <p className="mt-4 text-xs text-text-3">No HR employee record linked to this login, so no reference photo. Link it in <Link href="/hr/employees" className="underline">HR → Employees</Link>.</p>}
        </Card>
      </div>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card className="p-4">
      <span className="block text-xs text-text-2">{label}</span>
      <span className="mt-1 block text-lg font-semibold tabular-nums">{value}</span>
    </Card>
  );
}

function Photo({ url, label }: { url: string | null; label: string }) {
  return (
    <figure>
      <div className="aspect-[3/4] overflow-hidden rounded-xl bg-sunken">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {url ? <img src={url} alt={label} className="size-full object-cover" /> : <span className="grid size-full place-items-center px-1">None</span>}
      </div>
      <figcaption className="mt-1">{label}</figcaption>
    </figure>
  );
}
