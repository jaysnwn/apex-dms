"use server";

import { revalidatePath } from "next/cache";
import type { PostgrestError } from "@supabase/supabase-js";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/actions";
import { mediaConfigured, MEDIA_NOT_SET_UP, uploadFromServer } from "@/lib/media";
import { flushPushLater } from "@/lib/push";

// Office check-in with a selfie (0073): Salesmen and Managers check in and out;
// admins decide field starts, check people out, reopen days; Super Admin sets
// office places, the late time and view-only Managers.

export type OfficeState = {
  role: string; required: boolean; places: boolean; day: string;
  id: string | null; status: "none" | "pending" | "in" | "out" | "refused"; start_mode: string | null;
  checkin_at: string | null; late: boolean; checkout_at: string | null; place: string | null;
  decision_note: string | null; late_after: string | null;
};
type R = { ok?: boolean; error?: string; state?: OfficeState };

const num = (v: FormDataEntryValue | null) => (v === null || v === "" ? null : Number(v));

async function saveSelfie(form: FormData, tenantId: string, userId: string, what: "in" | "out" | "field"): Promise<{ path?: string; error?: string }> {
  const file = form.get("selfie");
  if (!(file instanceof Blob) || file.size < 2000) return { error: "Take a selfie first." };
  if (file.size > 3_000_000) return { error: "The selfie is too large. Try again." };
  if (!mediaConfigured()) return { error: MEDIA_NOT_SET_UP };
  const day = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const path = `${tenantId}/${userId}/${day}-${what}-${crypto.randomUUID().slice(0, 8)}.jpg`;
  const up = await uploadFromServer("attendance-selfies", path, file);
  return up.error ? { error: `Selfie could not be saved: ${up.error}` } : { path };
}

function done() {
  revalidatePath("/m", "layout");
  revalidatePath("/office");
  revalidatePath("/hr/attendance");
}

export async function officeCheckIn(form: FormData): Promise<R> {
  const { tenant, user } = await requireRole("salesman", "manager");
  const mode = form.get("mode") === "field" ? "field" : "office";
  const lat = num(form.get("lat")), lng = num(form.get("lng"));
  if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) return { error: "Turn on location (GPS) and try again." };
  const selfie = await saveSelfie(form, tenant.id, user.id, mode === "field" ? "field" : "in");
  if (selfie.error) return { error: selfie.error };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("office_check_in", {
    p_lat: lat, p_lng: lng, p_accuracy: num(form.get("accuracy")), p_selfie: selfie.path!,
    p_mode: mode, p_reason: String(form.get("reason") ?? "").slice(0, 300) || undefined,
  });
  if (error) return { error: dbError(error) };
  done();
  await flushPushLater();
  return { ok: true, state: data as unknown as OfficeState };
}

export async function officeCheckOut(form: FormData): Promise<R> {
  const { tenant, user } = await requireRole("salesman", "manager");
  const lat = num(form.get("lat")), lng = num(form.get("lng"));
  if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) return { error: "Turn on location (GPS) and try again." };
  const selfie = await saveSelfie(form, tenant.id, user.id, "out");
  if (selfie.error) return { error: selfie.error };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("office_check_out", {
    p_lat: lat, p_lng: lng, p_accuracy: num(form.get("accuracy")), p_selfie: selfie.path!,
    p_reason: String(form.get("reason") ?? "").slice(0, 300) || undefined,
  });
  if (error) return { error: dbError(error) };
  done();
  await flushPushLater();
  return { ok: true, state: data as unknown as OfficeState };
}

export async function officeState(): Promise<OfficeState | null> {
  await requireRole("salesman", "manager", "super_admin", "billing", "warehouse");
  const supabase = await createClient();
  const { data } = await supabase.rpc("office_day_state");
  return (data as unknown as OfficeState) ?? null;
}

export async function officePing(lat: number, lng: number, accuracy: number | null): Promise<{ ok: boolean }> {
  await requireRole("salesman");
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false };
  const supabase = await createClient();
  const { data } = await supabase.rpc("office_ping", { p_lat: lat, p_lng: lng, p_accuracy: accuracy });
  return { ok: data === true };
}

// May the salesman work in the field now (or when an offline order was taken)?
export async function assertFieldOpen(at?: string | null): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("office_field_open", { p_at: at ?? undefined });
  if (error) return null;   // never lock anyone out because a check failed
  return data === false ? "Check in at the office first (your day is not started, or you have checked out)." : null;
}

// ---------- admins ----------
async function admin(call: (s: Awaited<ReturnType<typeof createClient>>) => PromiseLike<{ error: PostgrestError | null }>): Promise<R> {
  await requireRole("super_admin", "manager");
  const supabase = await createClient();
  const { error } = await call(supabase);
  if (error) return { error: dbError(error) };
  done();
  await flushPushLater();
  return { ok: true };
}

export async function decideFieldStart(id: string, approve: boolean, note: string) {
  return admin((s) => s.rpc("office_decide_field", { p_id: id, p_approve: approve, p_note: note || undefined }));
}
export async function adminStartDay(userId: string, reason: string) {
  return admin((s) => s.rpc("office_admin_start", { p_user: userId, p_reason: reason }));
}
export async function adminCheckOut(id: string, at: string, reason: string) {
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return { error: "Choose the check-out time." };
  return admin((s) => s.rpc("office_admin_check_out", { p_id: id, p_at: when.toISOString(), p_reason: reason }));
}
export async function reopenDay(id: string, reason: string) {
  return admin((s) => s.rpc("office_reopen", { p_id: id, p_reason: reason }));
}
export async function setSelfieAsPhoto(employeeId: string, path: string | null) {
  return admin((s) => s.rpc("set_employee_photo", { p_employee: employeeId, p_path: (path ?? null) as string }));
}

export async function saveOfficePlace(input: { id?: string | null; name: string; lat: number; lng: number; radius: number; active: boolean }): Promise<R> {
  await requireRole("super_admin");
  if (!Number.isFinite(input.lat) || !Number.isFinite(input.lng)) return { error: "Set the location first." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_attendance_place", {
    p_id: (input.id ?? null) as string, p_name: input.name, p_lat: input.lat, p_lng: input.lng, p_radius: Math.round(input.radius), p_active: input.active,
  });
  if (error) return { error: dbError(error) };
  revalidatePath("/hr/attendance/places");
  return { ok: true };
}
export async function saveLateAfter(time: string): Promise<R> {
  await requireRole("super_admin");
  if (!/^\d{2}:\d{2}$/.test(time)) return { error: "Choose a time." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_late_after", { p_time: time });
  if (error) return { error: dbError(error) };
  revalidatePath("/hr/attendance/places");
  return { ok: true };
}
export async function setViewOnly(userId: string, on: boolean): Promise<R> {
  await requireRole("super_admin");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_member_view_only", { p_user: userId, p_on: on });
  if (error) return { error: dbError(error) };
  revalidatePath("/admin/users");
  return { ok: true };
}
