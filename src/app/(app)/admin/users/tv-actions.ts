"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { allowAttempt, TOO_MANY } from "@/lib/rate-limit";
import { passwordProblem } from "@/lib/password-policy";
import type { ActionState } from "./actions";

// The office TV's login (Users -> Office TV), Super Admin only, one per business.
//
// The TV signs in on the DMS's own sign-in page with this email and password and
// opens the sales screen (/tv.html). Its login is a member of no business: it can
// read only its screen's summary and live channel (0070). The service key is
// used only for the login account and the screen row, never to read business data.

const TV_NAME = "Office TV";
const emailSchema = z.string().trim().toLowerCase().email("Enter a valid email");

async function screenOf(tenantId: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("tv_screens")
    .select("id, user_id")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1);
  return { admin, screen: data?.[0] ?? null };
}

async function guard() {
  const { tenant, user } = await requireRole("super_admin");
  if (!(await allowAttempt(`admin:${user.id}`, 30, 600))) return { error: TOO_MANY } as const;
  return { tenant } as const;
}

const done = (ok: string): ActionState => {
  revalidatePath("/admin/users");
  return { ok };
};

export async function createTvLogin(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const g = await guard();
  if ("error" in g) return { error: g.error };
  const email = emailSchema.safeParse(formData.get("email") ?? "");
  if (!email.success) return { error: email.error.issues[0].message };
  const password = String(formData.get("password") ?? "");
  const problem = passwordProblem(password, { email: email.data });
  if (problem) return { error: problem };

  const { admin, screen } = await screenOf(g.tenant.id);
  if (screen?.user_id) {
    const { data: existing } = await admin.auth.admin.getUserById(screen.user_id);
    if (existing.user) return { error: "This business already has its TV login. Change its password or remove it first." };
  }

  const { data: made, error } = await admin.auth.admin.createUser({
    email: email.data,
    password,
    email_confirm: true,
    user_metadata: { full_name: TV_NAME },
  });
  if (error || !made.user) {
    return {
      error: /already|registered|exists/i.test(error?.message ?? "")
        ? "That email already has a login. Use an email just for the TV."
        : "Could not make the TV login. Try again.",
    };
  }
  const tvId = made.user.id;
  // A TV login is never a member of a business and never an app user (0070).
  await admin.from("profiles").update({ is_active: false, full_name: TV_NAME }).eq("id", tvId);

  const linked = screen
    ? await admin.from("tv_screens").update({ user_id: tvId }).eq("id", screen.id)
    : await admin.from("tv_screens").insert({ tenant_id: g.tenant.id, name: TV_NAME, user_id: tvId });
  if (linked.error) {
    await admin.auth.admin.deleteUser(tvId, true);
    return { error: "Could not link the TV login. Try again." };
  }
  return done(`TV login made. On the TV, open the DMS sign-in page and sign in as ${email.data}.`);
}

export async function changeTvPassword(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const g = await guard();
  if ("error" in g) return { error: g.error };
  const { admin, screen } = await screenOf(g.tenant.id);
  if (!screen?.user_id) return { error: "This business has no TV login yet." };
  const { data: tv } = await admin.auth.admin.getUserById(screen.user_id);
  const password = String(formData.get("password") ?? "");
  const problem = passwordProblem(password, { email: tv.user?.email });
  if (problem) return { error: problem };
  const { error } = await admin.auth.admin.updateUserById(screen.user_id, { password });
  if (error) return { error: "Could not change the password. Try again." };
  return done("Password changed. Use it the next time the TV signs in.");
}

// Switching off blocks the login: the TV is signed out within the hour and cannot sign in again.
export async function setTvOn(on: boolean): Promise<ActionState> {
  const g = await guard();
  if ("error" in g) return { error: g.error };
  const { admin, screen } = await screenOf(g.tenant.id);
  if (!screen?.user_id) return { error: "This business has no TV login yet." };
  const { error } = await admin.auth.admin.updateUserById(screen.user_id, { ban_duration: on ? "none" : "876000h" });
  if (error) return { error: "Could not change the TV login. Try again." };
  return done(on ? "TV login switched on. Sign in on the TV again." : "TV login switched off. The TV is signed out within the hour.");
}

// Removing frees the email; a new TV login can then be made.
export async function removeTvLogin(): Promise<ActionState> {
  const g = await guard();
  if ("error" in g) return { error: g.error };
  const { admin, screen } = await screenOf(g.tenant.id);
  if (!screen?.user_id) return { error: "This business has no TV login yet." };
  const { error } = await admin.auth.admin.deleteUser(screen.user_id, true);
  if (error && !/not.?found/i.test(error.message)) return { error: "Could not remove the TV login. Try again." };
  await admin.from("tv_screens").update({ user_id: null }).eq("id", screen.id);
  return done("TV login removed. The TV is signed out within the hour.");
}
