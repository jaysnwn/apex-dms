-- =============================================================================
-- Notifications for the office: admins, managers and billing staff (0072)
--
-- Asked by Jay 20 Dec 2026: when a salesman places an order / quotation, makes an
-- invoice, checks in or out at a shop, collects a payment, logs an expense or adds
-- a shop, every Super Admin, Manager and Office (billing) login hears about it on
-- the phone. Admins (Super Admin + Manager) also hear about leave requests
-- (already since 0069), returns, replacements, risky changes and big orders.
-- Salesmen get more reminders through the day. Entries the office makes for a
-- salesman notify nobody. No quiet hours.
--
--   1. notification_settings: each person can switch off kinds they do not want
--      (notify() skips them). company_settings.big_order_amount: orders at or
--      above it notify the admins (empty = off).
--   2. notify_staff(): one notification to every active member with the given
--      roles, except the person who did it.
--   3. From the salesman app (the signed-in person is a salesman):
--        sm_order, sm_invoice, sm_payment, sm_expense, sm_checkin, sm_checkout,
--        sm_new_shop                                    → Super Admin, Manager, Billing
--      and to the salesman himself on check-in: visit_dues (what the shop owes).
--   4. To the admins: return, replacement, big_order, sm_target (a salesman hit
--      a target), incentive_slab (a salesman reached a new incentive slab; he is
--      told too), risky_edit / risky_cancel / risky_delete / risky_date /
--      risky_backdated (dated before yesterday) / risky_writeoff (by anyone but themselves).
--   5. Scheduled (scheduled_notifications, run by pg_cron at India times, and
--      the old Vercel jobs as a fallback; every kind is sent once a day):
--        09:15 office_morning  collections waiting for verification (Billing,
--                              Manager), invoices waiting for dispatch (Billing,
--                              Warehouse)
--        09:30 morning         salesman: today's plan (as 0049)
--        10:30 no_checkin      admins: working salesmen with no check-in yet
--        13:30 midday          salesman: progress so far
--        17:30 evening         salesman: what is left (as 0049)
--        19:30 expenses        salesman: no expense logged today; cash still with him
--        20:00 incentive       salesman: how much more collection unlocks the next slab
--        20:00 summary         admins: the day's sales, collections and each salesman
--      Salesman reminders go out only on his working days: his HR weekly offs
--      (Sunday without an HR record), holidays and approved full-day leave skip.
--   6. Push goes out at once: after any notification is saved, the database asks
--      the app to send it (pg_net → /api/push/flush; the address is set per
--      environment in app_private.settings 'push_flush_url'). Without pg_net or
--      the address, the app still sends after each action and on every heartbeat.
--
-- Rollback: supabase/rollback/20261220000072_to_0071_down.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Settings
-- -----------------------------------------------------------------------------
create table public.notification_settings (
  tenant_id   uuid not null references public.tenants (id),
  user_id     uuid not null,
  muted       text[] not null default '{}' check (cardinality(muted) <= 80),
  updated_at  timestamptz not null default now(),
  primary key (tenant_id, user_id),
  foreign key (tenant_id, user_id) references public.tenant_members (tenant_id, user_id) on delete cascade
);
comment on table public.notification_settings is 'Kinds of notification each person switched off (0072).';
create trigger aa_tenant_stamp before insert or update of tenant_id on public.notification_settings
  for each row execute function public.tenant_stamp();
alter table public.notification_settings enable row level security;
create policy definer_tenant_fence on public.notification_settings for all to app_definer
  using (tenant_id = (select public.current_tenant_id()))
  with check (tenant_id = (select public.current_tenant_id()));
create policy notification_settings_select on public.notification_settings for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and user_id = (select auth.uid()));
revoke all on public.notification_settings from anon;
revoke insert, update, delete, truncate on public.notification_settings from authenticated;
grant select on public.notification_settings to authenticated;
grant all on public.notification_settings to app_definer;

alter table public.company_settings
  add column big_order_amount numeric(14,2) check (big_order_amount is null or big_order_amount > 0);
comment on column public.company_settings.big_order_amount is 'Orders at or above this total notify the admins (0072). Empty = off.';

-- Platform settings that are not a business's: the push address for this database.
create schema if not exists app_private;
revoke all on schema app_private from public, anon, authenticated;
create table if not exists app_private.settings (
  key   text primary key check (length(key) between 1 and 60),
  value text not null check (length(value) <= 500)
);
revoke all on app_private.settings from public, anon, authenticated;
grant usage on schema app_private to app_definer;
grant select on app_private.settings to app_definer;

-- -----------------------------------------------------------------------------
-- 2. notify() skips what the person switched off; notify_staff()
-- -----------------------------------------------------------------------------
create or replace function public.notify(p_tenant uuid, p_user uuid, p_kind text, p_title text, p_body text,
                                         p_url text, p_tone text default 'info', p_dedupe text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_tenant is null then return; end if;
  if not exists (select 1 from public.tenant_members where tenant_id = p_tenant and user_id = p_user and is_active) then return; end if;
  -- 0072: kinds the person switched off (the test notification always goes)
  if p_kind <> 'test' and exists (select 1 from public.notification_settings
                                   where tenant_id = p_tenant and user_id = p_user and p_kind = any (muted)) then
    return;
  end if;
  insert into public.notifications (tenant_id, user_id, kind, title, body, url, tone, dedupe_key)
  values (p_tenant, p_user, p_kind, left(p_title, 120), left(p_body, 300), p_url, coalesce(p_tone, 'info'), p_dedupe)
  on conflict do nothing;
end $$;

-- One notification to every active member with one of the roles, except p_except.
create or replace function public.notify_staff(p_tenant uuid, p_roles text[], p_kind text, p_title text, p_body text,
                                               p_url text, p_tone text, p_dedupe text, p_except uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_u uuid;
begin
  if p_tenant is null then return; end if;
  for v_u in select m.user_id from public.tenant_members m
              where m.tenant_id = p_tenant and m.is_active and m.role::text = any (p_roles)
                and m.user_id is distinct from p_except loop
    perform public.notify(p_tenant, v_u, p_kind, p_title, p_body, p_url, p_tone, p_dedupe || ':' || v_u);
  end loop;
end $$;
revoke all on function public.notify_staff(uuid, text[], text, text, text, text, text, text, uuid) from public, anon, authenticated;

-- The signed-in person's role in a business ('' for none: server jobs, imports).
create or replace function public.notif_actor_role(p_tenant uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select m.role::text from public.tenant_members m
                    where m.tenant_id = p_tenant and m.user_id = auth.uid() and m.is_active), '')
$$;
revoke all on function public.notif_actor_role(uuid) from public, anon, authenticated;

create or replace function public.notif_name(p_user uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(nullif(split_part(trim((select full_name from public.profiles where id = p_user)), ' ', 1), ''), 'Someone')
$$;
revoke all on function public.notif_name(uuid) from public, anon, authenticated;

create or replace function public.notif_today()
returns date language sql stable set search_path = public as $$
  select (now() at time zone 'Asia/Kolkata')::date
$$;

-- Does this person work on this day? HR weekly offs (Sunday without an HR record),
-- joining / leaving dates, the business's holidays and approved full-day leave.
create or replace function public.notif_works_on(p_tenant uuid, p_user uuid, p_day date)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare e public.hr_employees%rowtype;
begin
  select * into e from public.hr_employees
   where tenant_id = p_tenant and user_id = p_user
   order by (exit_date is null) desc, join_date desc nulls last limit 1;
  if e.id is not null then
    if e.exit_date is not null and e.exit_date < p_day then return false; end if;
    if e.join_date is not null and e.join_date > p_day then return false; end if;
    if extract(dow from p_day)::smallint = any (e.weekly_offs) then return false; end if;
    if exists (select 1 from public.hr_leaves l where l.employee_id = e.id and l.status = 'approved'
                and p_day between l.from_date and l.to_date and not l.half_day) then
      return false;
    end if;
  elsif extract(dow from p_day) = 0 then
    return false;
  end if;
  return not exists (select 1 from public.hr_holidays h where h.tenant_id = p_tenant and h.holiday_date = p_day);
end $$;
revoke all on function public.notif_works_on(uuid, uuid, date) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Settings a person changes for himself
-- -----------------------------------------------------------------------------
create or replace function public.my_notification_settings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_active_user() then raise exception 'Not signed in' using errcode = '42501'; end if;
  return jsonb_build_object(
    'muted', coalesce((select to_jsonb(muted) from public.notification_settings
                        where tenant_id = public.current_tenant_id() and user_id = auth.uid()), '[]'::jsonb),
    'big_order_amount', (select big_order_amount from public.company_settings where tenant_id = public.current_tenant_id()));
end $$;
revoke all on function public.my_notification_settings() from public, anon;
grant execute on function public.my_notification_settings() to authenticated;

create or replace function public.set_notification_muted(p_kind text, p_muted boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_active_user() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_kind is null or p_kind !~ '^[a-z_]{2,40}$' or p_kind = 'test' then raise exception 'Unknown notification' using errcode = '22023'; end if;
  insert into public.notification_settings (user_id, muted)
  values (auth.uid(), case when p_muted then array[p_kind] else '{}'::text[] end)
  on conflict (tenant_id, user_id) do update
     set muted = case when p_muted then array(select distinct x from unnest(notification_settings.muted || p_kind) x order by 1)
                      else array_remove(notification_settings.muted, p_kind) end,
         updated_at = now();
end $$;
revoke all on function public.set_notification_muted(text, boolean) from public, anon;
grant execute on function public.set_notification_muted(text, boolean) to authenticated;

create or replace function public.set_big_order_amount(p_amount numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('super_admin') then
    raise exception 'Only the Super Administrator can change this' using errcode = '42501';
  end if;
  if p_amount is not null and p_amount <= 0 then raise exception 'Enter an amount above zero, or leave it empty' using errcode = '22023'; end if;
  update public.company_settings set big_order_amount = p_amount where tenant_id = public.current_tenant_id();
end $$;
revoke all on function public.set_big_order_amount(numeric) from public, anon;
grant execute on function public.set_big_order_amount(numeric) to authenticated;

-- "Send me a test notification": the office opens /notifications, a salesman /m/notifications.
create or replace function public.notify_me_test()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_active_user() then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  perform public.notify(public.current_tenant_id(), auth.uid(), 'test', 'Notifications are on 🔔',
    case when public.has_role('salesman') then 'This is how you will hear about targets, approvals and orders.'
         else 'This is how you will hear about orders, payments, visits and approvals.' end,
    case when public.has_role('salesman') then '/m/notifications' else '/notifications' end, 'success',
    'test:' || to_char(now(), 'YYYYMMDDHH24MI'));
end $$;

-- -----------------------------------------------------------------------------
-- 4. From the salesman app → Super Admin, Manager, Billing
-- -----------------------------------------------------------------------------
-- Orders: deferred to the end of the save, so the totals and lines are in.
create or replace function public.staff_on_order()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  o public.orders%rowtype; v_role text; v_shop text; v_big numeric; v_who text; v_no text;
begin
  begin
    if auth.uid() is null then return null; end if;
    select * into o from public.orders where id = new.id;
    if o.id is null or o.status = 'cancelled' then return null; end if;
    v_role := public.notif_actor_role(o.tenant_id);
    if v_role = '' then return null; end if;
    select shop_name || coalesce(', ' || nullif(trim(billing_city), ''), '') into v_shop from public.retailers where id = o.retailer_id;
    v_who := public.notif_name(auth.uid());
    v_no := split_part(o.order_no, '/', -1);
    if v_role = 'salesman' then
      perform public.notify_staff(o.tenant_id, array['super_admin', 'manager', 'billing'], 'sm_order',
        format('🛒 %s · order %s', v_who, public.inr_text(o.grand_total)),
        format('%s · quotation %s', v_shop, v_no),
        '/sales/orders/' || o.id, 'info', 'sm_order:' || o.id, auth.uid());
    end if;
    select big_order_amount into v_big from public.company_settings where tenant_id = o.tenant_id;
    if v_big is not null and o.grand_total >= v_big then
      perform public.notify_staff(o.tenant_id, array['super_admin', 'manager'], 'big_order',
        format('💰 Big order: %s', public.inr_text(o.grand_total)),
        format('%s · by %s · quotation %s', v_shop, v_who, v_no),
        '/sales/orders/' || o.id, 'celebrate', 'big_order:' || o.id, auth.uid());
    end if;
    return null;
  exception when others then
    -- a notification must never stop the sale, payment or visit it is about
    raise warning 'staff_on_order: %', sqlerrm;
  end;
  return null;
end $$;
create constraint trigger zz_staff_on_order after insert on public.orders
  deferrable initially deferred for each row execute function public.staff_on_order();

-- Invoices made by a salesman; invoices backdated by the office.
create or replace function public.staff_on_invoice()
returns trigger language plpgsql security definer set search_path = public as $$
declare i public.invoices%rowtype; v_role text; v_shop text; v_who text;
begin
  begin
    if auth.uid() is null then return null; end if;
    select * into i from public.invoices where id = new.id;
    if i.id is null or i.status <> 'issued' or i.is_opening then return null; end if;
    v_role := public.notif_actor_role(i.tenant_id);
    if v_role = '' then return null; end if;
    select shop_name into v_shop from public.retailers where id = i.retailer_id;
    v_who := public.notif_name(auth.uid());
    if v_role = 'salesman' then
      perform public.notify_staff(i.tenant_id, array['super_admin', 'manager', 'billing'], 'sm_invoice',
        format('🧾 %s · invoice %s', v_who, public.inr_text(i.grand_total)),
        format('%s · %s', v_shop, i.invoice_no),
        '/sales/invoices/' || i.id, 'success', 'sm_invoice:' || i.id, auth.uid());
    elsif i.invoice_date < public.notif_today() - 1 then
      perform public.notify_staff(i.tenant_id, array['super_admin', 'manager'], 'risky_backdated',
        format('Backdated invoice: %s', i.invoice_no),
        format('%s · %s · dated %s, made today by %s', v_shop, public.inr_text(i.grand_total), to_char(i.invoice_date, 'DD Mon'), v_who),
        '/sales/invoices/' || i.id, 'warning', 'risky_backdated:inv:' || i.id, auth.uid());
    end if;
    return null;
  exception when others then
    -- a notification must never stop the sale, payment or visit it is about
    raise warning 'staff_on_invoice: %', sqlerrm;
  end;
  return null;
end $$;
create constraint trigger zz_staff_on_invoice after insert on public.invoices
  deferrable initially deferred for each row execute function public.staff_on_invoice();

-- Changes to an issued invoice by a person: edited totals, date, cancelled.
create or replace function public.staff_on_invoice_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_shop text; v_who text;
begin
  begin
    if auth.uid() is null or new.is_opening or public.notif_actor_role(new.tenant_id) = '' then return null; end if;
    select shop_name into v_shop from public.retailers where id = new.retailer_id;
    v_who := public.notif_name(auth.uid());
    if old.status = 'issued' and new.status = 'cancelled' then
      perform public.notify_staff(new.tenant_id, array['super_admin', 'manager'], 'risky_cancel',
        format('Invoice cancelled: %s', new.invoice_no),
        format('%s · %s · by %s%s', v_shop, public.inr_text(new.grand_total), v_who, coalesce(' — ' || nullif(trim(new.cancel_reason), ''), '')),
        '/sales/invoices/' || new.id, 'danger', 'risky_cancel:' || new.id, auth.uid());
      return null;
    end if;
    if new.status <> 'issued' then return null; end if;
    if new.grand_total is distinct from old.grand_total then
      perform public.notify_staff(new.tenant_id, array['super_admin', 'manager'], 'risky_edit',
        format('Invoice edited: %s', new.invoice_no),
        format('%s · %s → %s · by %s', v_shop, public.inr_text(old.grand_total), public.inr_text(new.grand_total), v_who),
        '/sales/invoices/' || new.id, 'warning', 'risky_edit:' || new.id || ':' || txid_current(), auth.uid());
    end if;
    if new.invoice_date is distinct from old.invoice_date then
      perform public.notify_staff(new.tenant_id, array['super_admin', 'manager'], 'risky_date',
        format('Invoice date changed: %s', new.invoice_no),
        format('%s · %s → %s · by %s', v_shop, to_char(old.invoice_date, 'DD Mon'), to_char(new.invoice_date, 'DD Mon'), v_who),
        '/sales/invoices/' || new.id, 'warning', 'risky_date:inv:' || new.id || ':' || txid_current(), auth.uid());
    end if;
    return null;
  exception when others then
    -- a notification must never stop the sale, payment or visit it is about
    raise warning 'staff_on_invoice_change: %', sqlerrm;
  end;
  return null;
end $$;
create trigger zz_staff_on_invoice_change after update of status, grand_total, invoice_date on public.invoices
  for each row execute function public.staff_on_invoice_change();

create or replace function public.staff_on_invoice_delete()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_shop text;
begin
  begin
    if auth.uid() is null or old.is_opening or public.notif_actor_role(old.tenant_id) = '' then return null; end if;
    select shop_name into v_shop from public.retailers where id = old.retailer_id;
    perform public.notify_staff(old.tenant_id, array['super_admin', 'manager'], 'risky_delete',
      format('Invoice deleted: %s', old.invoice_no),
      format('%s · %s · by %s', v_shop, public.inr_text(old.grand_total), public.notif_name(auth.uid())),
      '/sales/invoices', 'danger', 'risky_delete:' || old.id, auth.uid());
    return null;
  exception when others then
    -- a notification must never stop the sale, payment or visit it is about
    raise warning 'staff_on_invoice_delete: %', sqlerrm;
  end;
  return null;
end $$;
create trigger zz_staff_on_invoice_delete after delete on public.invoices
  for each row execute function public.staff_on_invoice_delete();

create or replace function public.staff_on_write_off()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_no text; v_shop text;
begin
  begin
    if auth.uid() is null or public.notif_actor_role(new.tenant_id) = '' then return null; end if;
    select i.invoice_no, r.shop_name into v_no, v_shop from public.invoices i join public.retailers r on r.id = i.retailer_id where i.id = new.invoice_id;
    perform public.notify_staff(new.tenant_id, array['super_admin', 'manager'], 'risky_writeoff',
      format('Written off %s: %s', public.inr_text(new.amount), v_no),
      format('%s · %s · by %s', v_shop, replace(new.reason, '_', ' '), public.notif_name(auth.uid())),
      '/sales/invoices/' || new.invoice_id, 'warning', 'risky_writeoff:' || new.id, auth.uid());
    return null;
  exception when others then
    -- a notification must never stop the sale, payment or visit it is about
    raise warning 'staff_on_write_off: %', sqlerrm;
  end;
  return null;
end $$;
create trigger zz_staff_on_write_off after insert on public.invoice_write_offs
  for each row execute function public.staff_on_write_off();

-- Payments collected by a salesman; payments backdated by the office.
create or replace function public.staff_on_payment()
returns trigger language plpgsql security definer set search_path = public as $$
declare p public.payments%rowtype; v_role text; v_shop text; v_who text;
begin
  begin
    if auth.uid() is null then return null; end if;
    select * into p from public.payments where id = new.id;
    if p.id is null or p.status in ('cancelled', 'bounced') then return null; end if;
    v_role := public.notif_actor_role(p.tenant_id);
    if v_role = '' then return null; end if;
    select shop_name into v_shop from public.retailers where id = p.retailer_id;
    v_who := public.notif_name(auth.uid());
    if v_role = 'salesman' then
      perform public.notify_staff(p.tenant_id, array['super_admin', 'manager', 'billing'], 'sm_payment',
        format('💵 %s collected %s', v_who, public.inr_text(p.amount)),
        format('%s · %s · %s', v_shop, upper(replace(p.method::text, '_', ' ')), coalesce(p.receipt_no, '')),
        '/payments/' || p.id, 'success', 'sm_payment:' || p.id, auth.uid());
    elsif p.payment_date < public.notif_today() - 1 then
      perform public.notify_staff(p.tenant_id, array['super_admin', 'manager'], 'risky_backdated',
        format('Backdated payment: %s', public.inr_text(p.amount)),
        format('%s · dated %s, entered today by %s · %s', v_shop, to_char(p.payment_date, 'DD Mon'), v_who, coalesce(p.receipt_no, '')),
        '/payments/' || p.id, 'warning', 'risky_backdated:pay:' || p.id, auth.uid());
    end if;
    if p.verified_at is not null and p.collected_by is not null then
      perform public.notify_incentive_slab(p.tenant_id, p.collected_by);
    end if;
    return null;
  exception when others then
    -- a notification must never stop the sale, payment or visit it is about
    raise warning 'staff_on_payment: %', sqlerrm;
  end;
  return null;
end $$;

create or replace function public.staff_on_payment_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_shop text;
begin
  begin
    if old.verified_at is null and new.verified_at is not null and new.collected_by is not null and new.status = 'received' then
      perform public.notify_incentive_slab(new.tenant_id, new.collected_by);
    end if;
    if auth.uid() is not null and new.payment_date is distinct from old.payment_date and public.notif_actor_role(new.tenant_id) <> '' then
      select shop_name into v_shop from public.retailers where id = new.retailer_id;
      perform public.notify_staff(new.tenant_id, array['super_admin', 'manager'], 'risky_date',
        format('Payment date changed: %s', public.inr_text(new.amount)),
        format('%s · %s → %s · by %s · %s', v_shop, to_char(old.payment_date, 'DD Mon'), to_char(new.payment_date, 'DD Mon'),
               public.notif_name(auth.uid()), coalesce(new.receipt_no, '')),
        '/payments/' || new.id, 'warning', 'risky_date:pay:' || new.id || ':' || txid_current(), auth.uid());
    end if;
    return null;
  exception when others then
    -- a notification must never stop the sale, payment or visit it is about
    raise warning 'staff_on_payment_change: %', sqlerrm;
  end;
  return null;
end $$;

-- Expenses a salesman sends in (submitted, or approved at once by the rules).
create or replace function public.staff_on_expense()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_cat text;
begin
  begin
    if auth.uid() is null or auth.uid() is distinct from new.employee_id then return null; end if;
    if new.status not in ('submitted', 'approved') then return null; end if;
    if tg_op = 'UPDATE' and old.status not in ('draft', 'returned') then return null; end if;
    if public.notif_actor_role(new.tenant_id) <> 'salesman' then return null; end if;
    select name into v_cat from public.expense_categories where id = new.category_id;
    perform public.notify_staff(new.tenant_id, array['super_admin', 'manager', 'billing'], 'sm_expense',
      format('🧾 %s logged an expense: %s', public.notif_name(auth.uid()), public.inr_text(new.amount)),
      format('%s%s · %s', coalesce(v_cat, 'Expense'), coalesce(' · ' || nullif(trim(new.description), ''), ''),
             case when new.status = 'approved' then 'approved by the rules' else 'waiting for approval' end),
      '/expenses/approve', 'info', 'sm_expense:' || new.id || ':' || coalesce(new.submitted_at::text, ''), auth.uid());
    return null;
  exception when others then
    -- a notification must never stop the sale, payment or visit it is about
    raise warning 'staff_on_expense: %', sqlerrm;
  end;
  return null;
end $$;
create trigger zz_staff_on_expense after insert or update of status on public.expenses
  for each row execute function public.staff_on_expense();

-- Check-in / check-out at a shop (visit_events is written by both).
create or replace function public.staff_on_visit_event()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v public.visits%rowtype; r public.retailers%rowtype; v_who text; v_time text; v_mins integer;
  v_ordered numeric; v_collected numeric; v_parts text[] := array[]::text[];
  v_out numeric; v_oldest integer; v_overdue numeric; v_geo text;
begin
  begin
    if new.action not in ('check_in', 'check_out') or auth.uid() is null then return null; end if;
    select * into v from public.visits where id = new.visit_id;
    if v.id is null or v.salesman_id is distinct from auth.uid() then return null; end if;
    if public.notif_actor_role(v.tenant_id) <> 'salesman' then return null; end if;
    select * into r from public.retailers where id = v.retailer_id;
    v_who := public.notif_name(auth.uid());
    v_time := to_char(new.happened_at at time zone 'Asia/Kolkata', 'HH12:MI am');
    if new.action = 'check_in' then
      v_geo := new.result ->> 'geo_status';
      perform public.notify_staff(v.tenant_id, array['super_admin', 'manager', 'billing'], 'sm_checkin',
        format('📍 %s is at %s', v_who, r.shop_name),
        format('Checked in %s%s%s', v_time, coalesce(' · ' || nullif(trim(r.billing_city), ''), ''),
               case when v_geo = 'outside' then format(' · ⚠ %s m away from the shop', round((new.result ->> 'distance_m')::numeric))
                    when v_geo = 'no_gps' then ' · no GPS' else '' end),
        '/routes', 'info', 'sm_checkin:' || v.id, auth.uid());
      -- the salesman: what this shop owes, before he starts talking
      select coalesce(sum(b.balance), 0), max(b.days_past_due), coalesce(sum(b.balance) filter (where b.days_past_due > 0), 0)
        into v_out, v_oldest, v_overdue
        from public.invoice_balances b where b.retailer_id = r.id and b.balance > 0;
      if v_out > 0 then
        perform public.notify(v.tenant_id, auth.uid(), 'visit_dues',
          format('%s owes %s', r.shop_name, public.inr_text(v_out)),
          case when v_overdue > 0 then format('%s overdue, oldest bill %s days past due. Ask for payment today.', public.inr_text(v_overdue), v_oldest)
               else 'Nothing overdue yet. A payment today keeps them clear.' end,
          '/m/outlets/' || r.id, case when v_overdue > 0 then 'warning' else 'info' end, 'visit_dues:' || v.id);
      end if;
    else
      v_mins := greatest(round(extract(epoch from (coalesce(v.checkout_at, new.happened_at) - v.checkin_at)) / 60), 0);
      select coalesce(sum(o.grand_total), 0) into v_ordered from public.orders o
       where o.retailer_id = r.id and o.salesman_id = auth.uid() and o.status <> 'cancelled'
         and (o.created_at at time zone 'Asia/Kolkata')::date = v.planned_date;
      select coalesce(sum(p.amount), 0) into v_collected from public.payments p
       where p.retailer_id = r.id and p.collected_by = auth.uid() and p.status not in ('cancelled', 'bounced')
         and p.payment_date = v.planned_date;
      v_parts := v_parts || format('%s min', v_mins);
      v_parts := v_parts || case when v_ordered > 0 then 'order ' || public.inr_text(v_ordered) else 'no order' end;
      if v_collected > 0 then v_parts := v_parts || ('collected ' || public.inr_text(v_collected)); end if;
      if nullif(trim(v.remarks), '') is not null then v_parts := v_parts || left(trim(v.remarks), 80); end if;
      perform public.notify_staff(v.tenant_id, array['super_admin', 'manager', 'billing'], 'sm_checkout',
        format('✅ %s left %s', v_who, r.shop_name),
        array_to_string(v_parts, ' · '),
        '/routes', case when v_ordered > 0 or v_collected > 0 then 'success' else 'info' end, 'sm_checkout:' || v.id, auth.uid());
    end if;
    return null;
  exception when others then
    -- a notification must never stop the sale, payment or visit it is about
    raise warning 'staff_on_visit_event: %', sqlerrm;
  end;
  return null;
end $$;
create trigger zz_staff_on_visit_event after insert on public.visit_events
  for each row execute function public.staff_on_visit_event();

-- Shops a salesman adds.
create or replace function public.staff_on_retailer()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    if auth.uid() is null or public.notif_actor_role(new.tenant_id) <> 'salesman' then return null; end if;
    perform public.notify_staff(new.tenant_id, array['super_admin', 'manager', 'billing'], 'sm_new_shop',
      format('🏪 New shop by %s: %s', public.notif_name(auth.uid()), new.shop_name),
      concat_ws(' · ', nullif(trim(new.billing_city), ''), nullif(trim(new.owner_name), ''), nullif(trim(new.mobile), ''), new.code),
      '/retailers/' || new.id, 'info', 'sm_new_shop:' || new.id, auth.uid());
    return null;
  exception when others then
    -- a notification must never stop the sale, payment or visit it is about
    raise warning 'staff_on_retailer: %', sqlerrm;
  end;
  return null;
end $$;
create trigger zz_staff_on_retailer after insert on public.retailers
  for each row execute function public.staff_on_retailer();

-- -----------------------------------------------------------------------------
-- 5. To the admins: returns, replacements, targets, incentive slabs
-- -----------------------------------------------------------------------------
create or replace function public.staff_on_credit_note()
returns trigger language plpgsql security definer set search_path = public as $$
declare c public.credit_notes%rowtype; v_shop text; v_total numeric; v_n integer;
begin
  begin
    if auth.uid() is null then return null; end if;
    select * into c from public.credit_notes where id = new.id;
    if c.id is null or c.status <> 'issued' or public.notif_actor_role(c.tenant_id) = '' then return null; end if;
    select shop_name into v_shop from public.retailers where id = c.retailer_id;
    if c.return_id is not null then
      select coalesce(sum(grand_total), 0), count(*) into v_total, v_n from public.credit_notes where return_id = c.return_id and status = 'issued';
    else
      v_total := c.grand_total; v_n := 1;
    end if;
    perform public.notify_staff(c.tenant_id, array['super_admin', 'manager'], 'return',
      format('↩ Return: %s · %s', v_shop, public.inr_text(v_total)),
      format('%s credit note%s · by %s%s', v_n, case when v_n = 1 then '' else 's' end, public.notif_name(auth.uid()),
             coalesce(' · ' || nullif(trim(c.reason), ''), '')),
      '/sales/returns/' || c.id, 'warning', 'return:' || coalesce(c.return_id, c.id), auth.uid());
    return null;
  exception when others then
    -- a notification must never stop the sale, payment or visit it is about
    raise warning 'staff_on_credit_note: %', sqlerrm;
  end;
  return null;
end $$;
create constraint trigger zz_staff_on_credit_note after insert on public.credit_notes
  deferrable initially deferred for each row execute function public.staff_on_credit_note();

create or replace function public.staff_on_replacement()
returns trigger language plpgsql security definer set search_path = public as $$
declare x public.replacements%rowtype; v_shop text; v_units numeric;
begin
  begin
    if auth.uid() is null then return null; end if;
    select * into x from public.replacements where id = new.id;
    if x.id is null or public.notif_actor_role(x.tenant_id) = '' then return null; end if;
    select shop_name into v_shop from public.retailers where id = x.retailer_id;
    select coalesce(sum(qty), 0) into v_units from public.replacement_lines where replacement_id = x.id;
    perform public.notify_staff(x.tenant_id, array['super_admin', 'manager'], 'replacement',
      format('🔁 Replacement: %s', v_shop),
      format('%s unit%s · %s · by %s%s', trim_scale(v_units), case when v_units = 1 then '' else 's' end, x.replacement_no,
             public.notif_name(auth.uid()), coalesce(' · ' || nullif(trim(x.note), ''), '')),
      '/sales/returns/' || x.id, 'warning', 'replacement:' || x.id, auth.uid());
    return null;
  exception when others then
    -- a notification must never stop the sale, payment or visit it is about
    raise warning 'staff_on_replacement: %', sqlerrm;
  end;
  return null;
end $$;
create constraint trigger zz_staff_on_replacement after insert on public.replacements
  deferrable initially deferred for each row execute function public.staff_on_replacement();

-- A new incentive slab reached this month (the "amount collected" rule).
create or replace function public.notify_incentive_slab(p_tenant uuid, p_salesman uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_day date := public.notif_today();
  v_from date := date_trunc('month', public.notif_today())::date;
  v_s public.incentive_schemes; v_counted numeric; v_earned numeric;
begin
  if p_salesman is null or not exists (select 1 from public.tenant_members where tenant_id = p_tenant and user_id = p_salesman and role = 'salesman' and is_active) then
    return;
  end if;
  select * into v_s from public.incentive_schemes where tenant_id = p_tenant and effective_from <= v_from order by effective_from desc limit 1;
  if v_s.id is null or v_s.collection_basis <> 'collected' then return; end if;
  select coalesce(sum(amount), 0) into v_counted from public.payments
   where tenant_id = p_tenant and collected_by = p_salesman and status = 'received' and verified_at is not null
     and payment_date between v_from and (v_from + interval '1 month - 1 day')::date;
  v_earned := public.incentive_collection_slab(v_s.collection_slabs, 'collected', v_counted);
  if v_earned <= 0 then return; end if;
  perform public.notify(p_tenant, p_salesman, 'incentive_slab', format('🎉 %s incentive unlocked!', public.inr_text(v_earned)),
    format('You have collected %s this month. Keep going for the next level!', public.inr_text(v_counted)),
    '/m/incentive', 'celebrate', 'slab:' || v_from || ':' || v_earned);
  perform public.notify_staff(p_tenant, array['super_admin', 'manager'], 'sm_target',
    format('🎉 %s reached the %s incentive', public.notif_name(p_salesman), public.inr_text(v_earned)),
    format('%s collected (verified) in %s.', public.inr_text(v_counted), to_char(v_day, 'Mon')),
    '/routes/incentives', 'celebrate', 'slab:' || p_salesman || ':' || v_from || ':' || v_earned, null);
end $$;
revoke all on function public.notify_incentive_slab(uuid, uuid) from public, anon, authenticated;

-- (an insert: deferred so the allocations and receipt number are in)
create constraint trigger zz_staff_on_payment after insert on public.payments
  deferrable initially deferred for each row execute function public.staff_on_payment();
create trigger zz_staff_on_payment_change after update of verified_at, payment_date on public.payments
  for each row execute function public.staff_on_payment_change();

-- A salesman's target hit (written to him by notify_targets) → the admins too.
create or replace function public.staff_on_note()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_what text;
begin
  begin
    v_what := case new.kind
      when 'target_sales_day' then 'today''s sales target'
      when 'target_collection_day' then 'today''s collection target'
      when 'target_sales_month' then 'the monthly sales target'
      when 'target_collection_month' then 'the monthly collection target'
    end;
    if v_what is null then return null; end if;
    perform public.notify_staff(new.tenant_id, array['super_admin', 'manager'], 'sm_target',
      format('🎯 %s hit %s', public.notif_name(new.user_id), v_what), new.body,
      case when new.kind like '%month' then '/routes/incentives' else '/command' end, 'celebrate',
      'target:' || new.user_id || ':' || coalesce(new.dedupe_key, new.id::text), new.user_id);
    return null;
  exception when others then
    -- a notification must never stop the sale, payment or visit it is about
    raise warning 'staff_on_note: %', sqlerrm;
  end;
  return null;
end $$;
create trigger zz_staff_on_note after insert on public.notifications
  for each row execute function public.staff_on_note();

-- -----------------------------------------------------------------------------
-- 6. Push at once: ask the app to send what was just saved (once per transaction)
-- -----------------------------------------------------------------------------
create or replace function public.push_ping()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_url text;
begin
  if coalesce(current_setting('app.push_pinged', true), '') = '1' then return null; end if;
  perform set_config('app.push_pinged', '1', true);
  if to_regnamespace('net') is null then return null; end if;
  select value into v_url from app_private.settings where key = 'push_flush_url';
  if v_url is null or v_url not like 'https://%' then return null; end if;
  begin
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 5000)'
      using v_url, '{}'::jsonb, '{"Content-Type": "application/json"}'::jsonb;
  exception when others then null;   -- pushing is best effort; the save must never fail for it
  end;
  return null;
end $$;
create trigger zz_push_ping after insert on public.notifications
  for each statement execute function public.push_ping();

-- -----------------------------------------------------------------------------
-- 7. Scheduled notifications (pg_cron at India times; the Vercel jobs as fallback)
--    office_morning / no_checkin / summary go to the office; the rest to each
--    salesman on his working days. "morning" first makes today's visit lists, as
--    opening the route would (best effort). "expenses": he worked today (a
--    check-in or an order) and logged no expense dated today; cash still with
--    him. "incentive": skipped once the top slab is reached (he was told then).
-- -----------------------------------------------------------------------------
create or replace function public.scheduled_notifications(p_tenant uuid, p_kind text)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_day date := public.notif_today();
  v_from date := date_trunc('month', public.notif_today())::date;
  v_n   integer := 0;
  s     record;
  v     jsonb; d jsonb;
  v_ds numeric; v_dc numeric; v_s numeric; v_c numeric; v_vp integer; v_vd integer; v_vm integer;
  v_parts text[];
  v_cnt integer; v_amt numeric; v_names text[];
  v_sch public.incentive_schemes; v_counted numeric; v_next jsonb; v_pending numeric;
  v_sales numeric; v_coll numeric; v_bills integer;
begin
  if p_kind not in ('morning', 'midday', 'evening', 'expenses', 'incentive', 'office_morning', 'no_checkin', 'summary') then
    raise exception 'Unknown kind' using errcode = '22023';
  end if;
  if auth.uid() is not null then raise exception 'Server only' using errcode = '42501'; end if;
  perform set_config('app.tenant_id', p_tenant::text, true);

  if p_kind = 'office_morning' then
    select count(*), coalesce(sum(amount), 0) into v_cnt, v_amt from public.payments
     where tenant_id = p_tenant and collected_by is not null and verified_at is null and status in ('received', 'cheque_pending');
    if v_cnt > 0 then
      perform public.notify_staff(p_tenant, array['billing', 'manager'], 'verify_waiting',
        format('💵 %s collection%s to verify · %s', v_cnt, case when v_cnt = 1 then '' else 's' end, public.inr_text(v_amt)),
        'Salesmen''s collections waiting for the office. Verify them once the money is handed over.',
        '/payments/verify', 'info', 'verify_waiting:' || v_day, null);
      v_n := v_n + 1;
    end if;
    select count(*), coalesce(sum(o.grand_total), 0) into v_cnt, v_amt from public.orders o
     where o.tenant_id = p_tenant and o.status = 'invoiced';
    if v_cnt > 0 then
      perform public.notify_staff(p_tenant, array['billing', 'warehouse'], 'dispatch_waiting',
        format('📦 %s invoice%s to dispatch', v_cnt, case when v_cnt = 1 then '' else 's' end),
        format('%s of goods invoiced and not yet dispatched.', public.inr_text(v_amt)),
        '/dispatch', 'info', 'dispatch_waiting:' || v_day, null);
      v_n := v_n + 1;
    end if;
    return v_n;
  end if;

  if p_kind = 'no_checkin' then
    select array_agg(public.notif_name(m.user_id) order by 1) into v_names
      from public.tenant_members m
     where m.tenant_id = p_tenant and m.role = 'salesman' and m.is_active
       and public.notif_works_on(p_tenant, m.user_id, v_day)
       and not exists (select 1 from public.visits x where x.salesman_id = m.user_id and x.checkin_at is not null
                        and (x.checkin_at at time zone 'Asia/Kolkata')::date = v_day);
    if coalesce(cardinality(v_names), 0) > 0 then
      perform public.notify_staff(p_tenant, array['super_admin', 'manager'], 'no_checkin',
        format('⏰ Not started yet: %s', array_to_string(v_names, ', ')),
        'No shop check-in by 10:30 am on a working day.', '/routes', 'warning', 'no_checkin:' || v_day, null);
      return 1;
    end if;
    return 0;
  end if;

  if p_kind = 'summary' then
    select coalesce(sum(grand_total), 0), count(*) into v_sales, v_bills from public.invoices
     where tenant_id = p_tenant and status = 'issued' and not is_opening and invoice_date = v_day;
    select coalesce(sum(amount), 0) into v_coll from public.payments
     where tenant_id = p_tenant and status in ('received', 'cheque_pending') and payment_date = v_day;
    v_parts := array[]::text[];
    for s in select m.user_id from public.tenant_members m where m.tenant_id = p_tenant and m.role = 'salesman' and m.is_active
              order by public.notif_name(m.user_id) loop
      d := public.salesman_progress(s.user_id, v_day) -> 'daily';
      v_ds := (d ->> 'sales_target')::numeric; v_s := (d ->> 'sales')::numeric; v_c := (d ->> 'collection')::numeric;
      v_vp := (d ->> 'visits_planned')::integer; v_vd := (d ->> 'visits_done')::integer;
      continue when v_s = 0 and v_c = 0 and v_vd = 0 and not public.notif_works_on(p_tenant, s.user_id, v_day);
      v_parts := v_parts || format('%s %s%s · %s visits%s', public.notif_name(s.user_id), public.inr_text(v_s),
        case when v_ds > 0 then '/' || public.inr_text(v_ds) else '' end,
        v_vd || case when v_vp > 0 then '/' || v_vp else '' end,
        case when v_ds > 0 and v_s >= v_ds then ' ✓' when v_ds > 0 then ' ✗' else '' end);
    end loop;
    if v_sales = 0 and v_coll = 0 and cardinality(v_parts) = 0 then return 0; end if;
    perform public.notify_staff(p_tenant, array['super_admin', 'manager'], 'summary',
      format('📊 Today: sold %s · collected %s', public.inr_text(v_sales), public.inr_text(v_coll)),
      format('%s invoice%s', v_bills, case when v_bills = 1 then '' else 's' end)
        || case when cardinality(v_parts) > 0 then ' · ' || array_to_string(v_parts, ' · ') else '' end,
      '/command', 'info', 'summary:' || v_day, null);
    return 1;
  end if;

  if p_kind = 'morning' then
    begin
      perform public.generate_route_visits(v_day, null);
    exception when others then null;
    end;
  end if;
  if p_kind = 'incentive' then
    select * into v_sch from public.incentive_schemes where tenant_id = p_tenant and effective_from <= v_from
     order by effective_from desc limit 1;
    if v_sch.id is null or v_sch.collection_basis <> 'collected' then return 0; end if;
  end if;

  for s in select m.user_id from public.tenant_members m where m.tenant_id = p_tenant and m.role = 'salesman' and m.is_active loop
    continue when not public.notif_works_on(p_tenant, s.user_id, v_day);
    v_parts := array[]::text[];

    if p_kind = 'expenses' then
      if (exists (select 1 from public.visits x where x.salesman_id = s.user_id and x.checkin_at is not null
                   and (x.checkin_at at time zone 'Asia/Kolkata')::date = v_day)
          or exists (select 1 from public.orders o where o.tenant_id = p_tenant and o.salesman_id = s.user_id
                      and (o.created_at at time zone 'Asia/Kolkata')::date = v_day))
         and not exists (select 1 from public.expenses e where e.tenant_id = p_tenant and e.employee_id = s.user_id
                          and e.expense_date = v_day and e.status <> 'cancelled') then
        perform public.notify(p_tenant, s.user_id, 'expense_reminder', 'Don''t forget today''s expenses 🧾',
          'Petrol, food, parking… add them now while you remember. It takes a minute.', '/m/expenses', 'warning',
          'expense_reminder:' || v_day);
        v_n := v_n + 1;
      end if;
      select count(*), coalesce(sum(amount), 0) into v_cnt, v_amt from public.payments
       where tenant_id = p_tenant and collected_by = s.user_id and method = 'cash' and status = 'received' and verified_at is null;
      if v_amt > 0 then
        perform public.notify(p_tenant, s.user_id, 'cash_in_hand', format('%s cash is still with you 💼', public.inr_text(v_amt)),
          format('%s collection%s not handed to the office yet. Hand it over so it counts for your incentive.', v_cnt,
                 case when v_cnt = 1 then '' else 's' end),
          '/m/collections', 'warning', 'cash_in_hand:' || v_day);
        v_n := v_n + 1;
      end if;
      continue;
    end if;

    if p_kind = 'incentive' then
      select coalesce(sum(amount) filter (where verified_at is not null and status = 'received'), 0),
             coalesce(sum(amount) filter (where verified_at is null and status in ('received', 'cheque_pending')), 0)
        into v_counted, v_pending
        from public.payments
       where tenant_id = p_tenant and collected_by = s.user_id
         and payment_date between v_from and (v_from + interval '1 month - 1 day')::date;
      select e into v_next from jsonb_array_elements(v_sch.collection_slabs) e
       where (e->>'min_amount')::numeric > v_counted order by (e->>'min_amount')::numeric limit 1;
      continue when v_next is null;
      perform public.notify(p_tenant, s.user_id, 'incentive_push',
        format('%s more unlocks your %s incentive 💪', public.inr_text((v_next->>'min_amount')::numeric - v_counted),
               public.inr_text((v_next->>'amount')::numeric)),
        format('Collected %s this month (verified)%s. Every collection counts!', public.inr_text(v_counted),
               case when v_pending > 0 then format(', %s more waiting for the office', public.inr_text(v_pending)) else '' end),
        '/m/incentive', 'info', 'incentive_push:' || v_day);
      v_n := v_n + 1;
      continue;
    end if;

    v := public.salesman_progress(s.user_id, v_day);
    d := v -> 'daily';
    v_ds := (d ->> 'sales_target')::numeric; v_dc := (d ->> 'collection_target')::numeric;
    v_s := (d ->> 'sales')::numeric; v_c := (d ->> 'collection')::numeric;
    v_vp := (d ->> 'visits_planned')::integer; v_vd := (d ->> 'visits_done')::integer;
    v_vm := coalesce((d ->> 'visits_missed')::integer, 0);
    if p_kind = 'morning' then
      if v_vp > 0 then v_parts := v_parts || format('%s shop%s on your route', v_vp, case when v_vp = 1 then '' else 's' end); end if;
      if v_ds > 0 then v_parts := v_parts || format('sell %s', public.inr_text(v_ds)); end if;
      if v_dc > 0 then v_parts := v_parts || format('collect %s', public.inr_text(v_dc)); end if;
      continue when cardinality(v_parts) = 0;
      perform public.notify(p_tenant, s.user_id, 'morning_plan', 'Good morning! Today''s plan ☀️',
        'Today: ' || array_to_string(v_parts, ' · '), '/m', 'info', 'morning:' || v_day);
    elsif p_kind = 'midday' then
      if v_ds > 0 then v_parts := v_parts || format('%s of %s sold', public.inr_text(v_s), public.inr_text(v_ds)); end if;
      if v_dc > 0 then v_parts := v_parts || format('%s of %s collected', public.inr_text(v_c), public.inr_text(v_dc)); end if;
      if v_vp > v_vd + v_vm then
        v_parts := v_parts || format('%s shop%s left', v_vp - v_vd - v_vm, case when v_vp - v_vd - v_vm = 1 then '' else 's' end);
      end if;
      continue when cardinality(v_parts) = 0;
      perform public.notify(p_tenant, s.user_id, 'midday_progress',
        case when (v_ds = 0 or v_s >= v_ds) and (v_dc = 0 or v_c >= v_dc) then 'Targets done before lunch! 🔥'
             else 'Halfway through the day 🕐' end,
        array_to_string(v_parts, ' · ') || '.', '/m', 'info', 'midday:' || v_day);
    else
      if v_ds > 0 and v_s < v_ds then v_parts := v_parts || format('%s more sales', public.inr_text(v_ds - v_s)); end if;
      if v_dc > 0 and v_c < v_dc then v_parts := v_parts || format('%s more collection', public.inr_text(v_dc - v_c)); end if;
      if v_vp > v_vd + v_vm then
        v_parts := v_parts || format('%s shop%s to visit', v_vp - v_vd - v_vm, case when v_vp - v_vd - v_vm = 1 then '' else 's' end);
      end if;
      continue when cardinality(v_parts) = 0;
      perform public.notify(p_tenant, s.user_id, 'evening_push', 'You can still hit today''s target 💪',
        array_to_string(v_parts, ' · ') || '. One more shop can do it!', '/m', 'warning', 'evening:' || v_day);
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function public.scheduled_notifications(uuid, text) from public, anon, authenticated;
grant execute on function public.scheduled_notifications(uuid, text) to service_role, postgres;

-- Every active business, one after another (pg_cron runs this; one business
-- failing never stops the others). Not owner-rights: it runs as the job's role.
create or replace function public.run_notification_slot(p_slot text)
returns integer language plpgsql set search_path = public as $$
declare t record; v_n integer := 0; v_kinds text[];
begin
  if auth.uid() is not null then raise exception 'Server only' using errcode = '42501'; end if;
  v_kinds := case p_slot when 'evening_close' then array['incentive', 'summary'] else array[p_slot] end;
  for t in select id from public.tenants where status in ('trial', 'active') loop
    for i in 1 .. cardinality(v_kinds) loop
      begin
        v_n := v_n + public.scheduled_notifications(t.id, v_kinds[i]);
      exception when others then
        raise warning 'notifications % for %: %', v_kinds[i], t.id, sqlerrm;
      end;
    end loop;
  end loop;
  return v_n;
end $$;
revoke all on function public.run_notification_slot(text) from public, anon, authenticated;
grant execute on function public.run_notification_slot(text) to service_role, postgres;

-- -----------------------------------------------------------------------------
-- 8. Owners: the owner-rights functions run inside the tenant fence
-- -----------------------------------------------------------------------------
grant create on schema public to app_definer;
alter function public.notify_staff(uuid, text[], text, text, text, text, text, text, uuid) owner to app_definer;
alter function public.notif_actor_role(uuid) owner to app_definer;
alter function public.notif_name(uuid) owner to app_definer;
alter function public.notif_works_on(uuid, uuid, date) owner to app_definer;
alter function public.my_notification_settings() owner to app_definer;
alter function public.set_notification_muted(text, boolean) owner to app_definer;
alter function public.set_big_order_amount(numeric) owner to app_definer;
alter function public.staff_on_order() owner to app_definer;
alter function public.staff_on_invoice() owner to app_definer;
alter function public.staff_on_invoice_change() owner to app_definer;
alter function public.staff_on_invoice_delete() owner to app_definer;
alter function public.staff_on_write_off() owner to app_definer;
alter function public.staff_on_payment() owner to app_definer;
alter function public.staff_on_payment_change() owner to app_definer;
alter function public.staff_on_expense() owner to app_definer;
alter function public.staff_on_visit_event() owner to app_definer;
alter function public.staff_on_retailer() owner to app_definer;
alter function public.staff_on_credit_note() owner to app_definer;
alter function public.staff_on_replacement() owner to app_definer;
alter function public.notify_incentive_slab(uuid, uuid) owner to app_definer;
alter function public.staff_on_note() owner to app_definer;
alter function public.push_ping() owner to app_definer;
revoke create on schema public from app_definer;

-- Trigger functions are never called through the API.
revoke all on function public.staff_on_order(), public.staff_on_invoice(), public.staff_on_invoice_change(),
  public.staff_on_invoice_delete(), public.staff_on_write_off(), public.staff_on_payment(), public.staff_on_payment_change(),
  public.staff_on_expense(), public.staff_on_visit_event(), public.staff_on_retailer(), public.staff_on_credit_note(),
  public.staff_on_replacement(), public.staff_on_note(), public.push_ping() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 9. The clock: pg_cron at India times (UTC below), pg_net for the push call.
--    Only where the database offers them (Supabase does; a plain test database
--    does not, and then the Vercel jobs and the app's heartbeat do the work).
-- -----------------------------------------------------------------------------
do $$
declare
  v_jobs text[][] := array[
    ['dms-notify-office-morning', '45 3 * * *', 'office_morning'],   -- 09:15
    ['dms-notify-morning',        '0 4 * * *',  'morning'],          -- 09:30
    ['dms-notify-no-checkin',     '0 5 * * *',  'no_checkin'],       -- 10:30
    ['dms-notify-midday',         '0 8 * * *',  'midday'],           -- 13:30
    ['dms-notify-evening',        '0 12 * * *', 'evening'],          -- 17:30
    ['dms-notify-expenses',       '0 14 * * *', 'expenses'],         -- 19:30
    ['dms-notify-evening-close',  '30 14 * * *', 'evening_close']    -- 20:00 incentive + summary
  ];
  i integer;
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    begin
      create extension if not exists pg_net with schema extensions;
      grant usage on schema net to app_definer;
      grant execute on all functions in schema net to app_definer;
    exception when others then raise notice 'pg_net not enabled: %', sqlerrm;
    end;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      create extension if not exists pg_cron with schema pg_catalog;
      for i in 1 .. array_length(v_jobs, 1) loop
        perform cron.schedule(v_jobs[i][1], v_jobs[i][2], format('select public.run_notification_slot(%L)', v_jobs[i][3]));
      end loop;
    exception when others then raise notice 'pg_cron not enabled: %', sqlerrm;
    end;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 10. Checks
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0072 check failed: owner-rights function outside the fence';
  end if;
  if exists (select 1 from public.notification_settings) then
    raise exception '0072 check failed: a new table must start empty';
  end if;
  if exists (select 1 from public.company_settings where big_order_amount is not null) then
    raise exception '0072 check failed: big orders start switched off';
  end if;
end $$;
