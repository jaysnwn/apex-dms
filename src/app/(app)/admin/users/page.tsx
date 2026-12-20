import type { Metadata } from "next";
import { ViewOnlySwitch } from "./view-only-switch";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { ROLE_LABELS, ROLES, type AppRole } from "@/lib/roles";
import { Badge, Card, PageHeader } from "@/components/ui";
import { CreateUserForm, EditUserForm, type UserRow } from "./user-forms";
import { TvLoginCard } from "./tv-form";
import { readTvLogin } from "./tv-login";

export const metadata: Metadata = { title: "Users" };

export default async function UsersPage() {
  const { profile: me, tenant } = await requireRole("super_admin");
  const supabase = await createClient();
  // People of this business only, with their role and status here.
  const { data } = await supabase.rpc("list_members");
  const users = ((data ?? []) as (UserRow & { role: AppRole })[]);
  const [{ data: brands }, { data: access }, tv, { data: viewOnly }] = await Promise.all([
    supabase.from("brands").select("id, name").eq("is_active", true).order("name"),
    supabase.from("profile_brands").select("user_id, brand_id"),
    readTvLogin(tenant.id).catch(() => null),
    supabase.from("tenant_members").select("user_id").eq("view_only", true),
  ]);
  const isViewOnly = new Set((viewOnly ?? []).map((v) => v.user_id as string));
  const brandList = brands ?? [];
  const accessOf = (id: string) => (access ?? []).filter((a) => a.user_id === id).map((a) => a.brand_id as string);
  const brandName = new Map(brandList.map((b) => [b.id as string, b.name as string]));

  const counts = ROLES.map((r) => ({ role: r, n: users.filter((u) => u.role === r && u.is_active).length }));

  return (
    <>
      <PageHeader
        title="Users"
        description={`People who work for ${tenant.display_name}. Each gets their own login; their role here decides what they can see and change.`}
      />

      <div className="mb-6 flex flex-wrap gap-2">
        {counts.map((c) => (
          <Badge key={c.role}>
            {ROLE_LABELS[c.role]}: <span className="tabular ml-1 font-semibold">{c.n}</span>
          </Badge>
        ))}
      </div>

      <Card className="mb-8 p-5">
        <h2 className="mb-1 font-semibold text-slate-900">Add a user</h2>
        <p className="mb-4 text-sm text-slate-500">
          If the email already has a login (for another organization), that person is added here and keeps their password.
        </p>
        <CreateUserForm brands={brandList} />
      </Card>

      <Card className="mb-8 p-5">
        <h2 className="mb-1 font-semibold text-slate-900">Office TV</h2>
        <p className="mb-4 text-sm text-slate-500">
          The TV&apos;s own login. On the TV, open the DMS sign-in page and sign in with it: the TV shows today&apos;s
          sales live and stays signed in. It can see nothing else in the DMS.
        </p>
        <TvLoginCard tv={tv} />
      </Card>

      <h2 className="mb-3 text-sm font-semibold text-slate-900">All users ({users.length})</h2>
      <div className="space-y-3">
        {users.map((u) => (
          <details key={u.id} className="group rounded-xl border border-slate-200 bg-surface open:shadow-sm">
            <summary className="flex cursor-pointer list-none items-center gap-3 p-4">
              <div className="grid size-9 shrink-0 place-items-center rounded-full bg-slate-100 text-sm font-semibold text-slate-600">
                {(u.full_name || u.email || "?").slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-slate-900">
                  {u.full_name || "(no name)"} {u.id === me.id && <span className="text-slate-400">· you</span>}
                </div>
                <div className="truncate text-sm text-slate-500">{u.email}</div>
              </div>
              <div className="hidden gap-1 sm:flex">
                <Badge tone="blue">{ROLE_LABELS[u.role]}{u.role === "manager" && isViewOnly.has(u.id) ? " · view only" : ""}</Badge>
                <Badge>{u.role === "super_admin" ? "All brands" : u.role === "ca" ? "GST filing only" : accessOf(u.id).map((b) => brandName.get(b)).filter(Boolean).join(" + ") || "No brand"}</Badge>
                {u.shared && <Badge tone="amber">Also another organization</Badge>}
              </div>
              {u.is_active ? <Badge tone="green">Active</Badge> : <Badge tone="red">Disabled</Badge>}
            </summary>
            <div className="border-t border-slate-100 p-4">
              {u.role === "manager" && u.id !== me.id && <ViewOnlySwitch userId={u.id} name={u.full_name || "He"} initial={isViewOnly.has(u.id)} />}
              <EditUserForm user={u} isSelf={u.id === me.id} brands={brandList} brandIds={accessOf(u.id)} />
            </div>
          </details>
        ))}
      </div>
    </>
  );
}
