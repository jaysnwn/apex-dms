-- Office TV sales screen: live total, graph and a celebration on every confirmed sale.
-- The TV signs in with its own login. That login belongs to one screen, is never a member
-- of a business, and can read nothing in the DMS except tv_snapshot() and its own live channel.
-- Applied to dms-staging on 2026-12-18 (as tv_sales_screen + tv_sales_screen_login). Renumbered 0063 -> 0070 for release:
-- replacements already holds version 0063, and HR is 0069.

create table if not exists public.tv_screens (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  name         text not null default 'Office TV',
  user_id      uuid unique,   -- an auth.users id; no foreign key, as no business table has a single-column one
  daily_target numeric check (daily_target is null or daily_target > 0),
  is_active    boolean not null default true,
  created_at   timestamptz not null default now()
);
comment on table public.tv_screens is 'Office TV sales screens. Row level security on, no policy, on purpose: reached only through owner-rights functions, never directly from the API.';
comment on column public.tv_screens.user_id is 'The TV''s own login. It must not be a member of any business.';
comment on column public.tv_screens.daily_target is 'Rupees for the day. Empty: the sum of the salesmen''s targets for today.';
alter table public.tv_screens enable row level security;
-- Stamped and audited like every business table; still no reading rights for logins.
create trigger aa_tenant_stamp before insert or update of tenant_id on public.tv_screens
  for each row execute function public.tenant_stamp();
create trigger tv_screens_audit after insert or delete or update on public.tv_screens
  for each row execute function public.audit_row();
revoke all on public.tv_screens from public, anon, authenticated;
create policy definer_tenant_fence on public.tv_screens for all to app_definer
  using (tenant_id = (select public.current_tenant_id())) with check (tenant_id = (select public.current_tenant_id()));
grant all on public.tv_screens to app_definer;
create index if not exists tv_screens_tenant_idx on public.tv_screens (tenant_id) where is_active;

-- Today's confirmed sales (IST) for the signed-in TV.
create or replace function public.tv_snapshot()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_s      public.tv_screens%rowtype;
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
  v_start  timestamptz := (v_today::timestamp at time zone 'Asia/Kolkata');
  v_target numeric;
begin
  select * into v_s from public.tv_screens where user_id = auth.uid() and is_active;
  if not found then
    raise exception 'This account is not a TV screen' using errcode = '42501';
  end if;

  v_target := coalesce(v_s.daily_target, (
    select round(sum(coalesce(t.daily_sales_target, t.sales_target / (t.period_end - t.period_start + 1))))
      from public.targets t
     where t.tenant_id = v_s.tenant_id and v_today between t.period_start and t.period_end));

  return jsonb_build_object(
    'screen_id',   v_s.id,
    'screen',      v_s.name,
    'company',     (select display_name from public.tenants where id = v_s.tenant_id),
    'today',       v_today,
    'server_time', now(),
    'target',      nullif(v_target, 0),
    'sales', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', o.id, 'at', i.created_at, 'amount', i.grand_total,
               'shop', coalesce(r.shop_name, i.retailer_snapshot->>'shop_name'),
               'salesman', p.full_name, 'order_no', o.order_no)
             order by i.created_at)
        from public.invoices i
        join public.orders o on o.id = i.order_id
        left join public.retailers r on r.id = i.retailer_id
        left join public.profiles p on p.id = o.salesman_id
       where i.tenant_id = v_s.tenant_id
         and i.created_at >= v_start
         and i.status <> 'cancelled'
         and not coalesce(i.is_opening, false)), '[]'::jsonb));
end
$function$;
revoke all on function public.tv_snapshot() from public, anon;
grant execute on function public.tv_snapshot() to authenticated;

-- Tell the screens when a quotation becomes a sale, or when today's figures change.
-- Never blocks an order: any error here is only logged.
create or replace function public.tv_on_order()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_event   text;
  v_payload jsonb;
  v_inv     record;
  v_screen  uuid;
begin
  begin
    if new.status = 'invoiced' and old.status = 'quotation' then
      select id, created_at, grand_total, is_opening, retailer_snapshot into v_inv
        from public.invoices where order_id = new.id;
      if coalesce(v_inv.is_opening, false) then return null; end if;
      v_event := 'sale';
      v_payload := jsonb_build_object(
        'id', new.id,
        'at', coalesce(v_inv.created_at, now()),
        'amount', coalesce(v_inv.grand_total, new.grand_total),
        'shop', coalesce((select shop_name from public.retailers where id = new.retailer_id),
                         v_inv.retailer_snapshot->>'shop_name'),
        'salesman', (select full_name from public.profiles where id = new.salesman_id),
        'order_no', new.order_no);
    elsif (new.status = 'cancelled' and old.status in ('invoiced', 'dispatched', 'delivered'))
       or (new.grand_total is distinct from old.grand_total and new.status in ('invoiced', 'dispatched', 'delivered'))
       or (new.salesman_id is distinct from old.salesman_id and new.status in ('invoiced', 'dispatched', 'delivered')) then
      v_event := 'refresh';
      v_payload := jsonb_build_object('id', new.id);
    else
      return null;
    end if;

    for v_screen in select id from public.tv_screens where tenant_id = new.tenant_id and is_active and user_id is not null loop
      perform realtime.send(v_payload, v_event, 'tv:' || v_screen, true);
    end loop;
  exception when others then
    raise warning 'tv_on_order skipped: %', sqlerrm;
  end;
  return null;
end
$function$;
revoke all on function public.tv_on_order() from public, anon, authenticated;

drop trigger if exists zz_tv_on_order on public.orders;
create trigger zz_tv_on_order
  after update of status, grand_total, salesman_id on public.orders
  for each row execute function public.tv_on_order();

-- A TV may listen only to its own screen's private channel 'tv:<screen id>'.
create or replace function public.tv_my_topic()
returns text
language sql
stable
security definer
set search_path to 'public'
as $function$
  select 'tv:' || id from public.tv_screens where user_id = auth.uid() and is_active
$function$;
revoke all on function public.tv_my_topic() from public, anon;
grant execute on function public.tv_my_topic() to authenticated;

-- Only where Supabase Realtime exists (the test and rehearsal databases have no realtime schema).
do $do$
begin
  if to_regclass('realtime.messages') is not null then
    drop policy if exists "tv screens hear their own channel" on realtime.messages;
    create policy "tv screens hear their own channel" on realtime.messages
      for select to authenticated
      using (extension = 'broadcast' and realtime.topic() = public.tv_my_topic());
  end if;
end
$do$;

-- Link a login to a screen. Refuses any login that is a member of a business.
create or replace function public.tv_attach_login(p_screen uuid, p_email text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_user uuid;
begin
  select id into v_user from auth.users where lower(email) = lower(trim(p_email));
  if v_user is null then raise exception 'No login with the email %', p_email using errcode = 'P0002'; end if;
  if exists (select 1 from public.tenant_members where user_id = v_user) then
    raise exception '% is a member of a business. Make a separate login just for the TV.', p_email using errcode = 'P0001';
  end if;
  update public.profiles set is_active = false, full_name = coalesce(nullif(full_name, ''), 'Office TV') where id = v_user;
  update public.tv_screens set user_id = v_user where id = p_screen;
  if not found then raise exception 'Screen not found' using errcode = 'P0002'; end if;
end
$function$;
revoke all on function public.tv_attach_login(uuid, text) from public, anon, authenticated;

-- The TV login is a member of no business, so these owner-rights functions cannot sit
-- inside the business fence; each one finds its screen (and so its business) itself.
create or replace function public.platform_definer_allowlist()
returns setof text language sql immutable set search_path = public as $$
  select unnest(array[
    'current_tenant_id', 'is_platform_admin', 'my_tenants',            -- decide the tenant
    'is_tenant_member',
    'current_app_role', 'has_role', 'is_active_user',                  -- role in that tenant
    'handle_new_user', 'profile_sync_membership', 'guard_last_owner',  -- identity + membership
    'tenant_stamp', 'audit_row', 'audit_log_tenant_default',           -- stamp / audit every row
    'storage_object_tenant', 'storage_user_folder',                    -- storage paths
    'tenant_public_profile',                                           -- branded login page
    'member_tenant_count', 'find_user_id_by_email',                    -- not callable from the API
    'system_health', 'report_app_error',                               -- ops (0025)
    'rate_limit_hit',                                                  -- rate limits (0027)
    'group_invoice_feed',                                              -- 0066, not callable from the API
    'tv_snapshot', 'tv_my_topic', 'tv_on_order', 'tv_attach_login',    -- 0070, the TV login is in no business
    'rls_auto_enable'                                                  -- Supabase-managed
  ])
$$;
revoke all on function public.platform_definer_allowlist() from public, anon, authenticated;

-- Setting up a TV:
-- 1. Supabase dashboard > Authentication > Users > Add user: an email just for the TV, a password, auto-confirm.
-- 2. Make the screen and link the login:
--      insert into public.tv_screens (tenant_id, name, daily_target)
--      select id, 'Office TV', 50000 from public.tenants where slug = 'apex' returning id;
--      select public.tv_attach_login('<screen id>', 'tv@yourcompany.com');
