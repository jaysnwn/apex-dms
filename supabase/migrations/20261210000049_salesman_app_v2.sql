-- Salesman app v2 (0049)
--
-- What changes for a salesman:
--   1. Every shop of his business (not the personal customers) is open to him: name, outstanding, dues,
--      statement, orders and payments. His route is a reminder of which shops to
--      visit today, not a wall. Collecting from a shop that is not on his route
--      is allowed. (The incentive still counts only "his" shops: assigned to him
--      or on his route; nothing in the incentive changes.)
--   2. He can turn his own quotation into an invoice himself, with exactly the
--      office's checks and no overrides: today's date only, his discount cap
--      (already enforced on the quotation), blocked when stock is short, when
--      the shop is over its credit limit, or on hold / blocked / inactive.
--      company_settings.salesman_can_invoice = false switches this off for everyone.
--   3. Daily and weekly targets come from the monthly target: daily = monthly ÷
--      working days (Mon–Sat) in the target period, weekly = daily × working
--      days of this week inside the period. A Manager can set a daily figure
--      per salesman instead (targets.daily_sales_target / daily_collection_target).
--      salesman_progress() gives day / week / month in one call.
--   4. One phone at a time: device_sessions keeps the one active sign-in per
--      salesman. A new sign-in asks first, then ends the old one; the old phone
--      is signed out on its next screen. The office can end it (device_reset).
--   5. Notifications: one notifications table per person, written by triggers
--      (expense decided / reimbursed, collection verified / rejected, order
--      invoiced by the office / dispatched / delivered / cancelled, daily /
--      weekly / monthly sales and collection target hit, all visits done) and by
--      scheduled_notifications() (morning plan, evening reminder) which the
--      server's daily jobs call. Phones subscribe for push in push_subscriptions;
--      the server sends the push and marks pushed_at.

-- -----------------------------------------------------------------------------
-- 1. Every shop is visible to a salesman
-- -----------------------------------------------------------------------------
create or replace function public.can_see_retailer(p_retailer_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when public.has_role('super_admin', 'manager', 'billing', 'warehouse') then true
    -- 0049: any shop of the business (the route is a reminder, not a limit),
    -- never a personal customer (friends and family billed by the office)
    when public.has_role('salesman') then exists (select 1 from public.retailers r where r.id = p_retailer_id and not r.is_personal)
    else false
  end
$$;

-- -----------------------------------------------------------------------------
-- 2. Settings and targets
-- -----------------------------------------------------------------------------
-- Empty (null) means yes: the existing settings row is not changed by the upgrade.
alter table public.company_settings
  add column salesman_can_invoice boolean;

alter table public.targets
  add column daily_sales_target numeric(14,2) check (daily_sales_target is null or daily_sales_target >= 0),
  add column daily_collection_target numeric(14,2) check (daily_collection_target is null or daily_collection_target >= 0);

-- -----------------------------------------------------------------------------
-- 3. Quotation → invoice by the salesman himself (same checks, no overrides)
-- -----------------------------------------------------------------------------
-- confirm_order as in 0040, with only its first check widened. Written out in
-- full (the repository shows the code that runs).
-- NOTE for the invoice-date-at-billing branch (0042, not on main yet): its
-- 5-argument confirm_order must carry this same salesman block, plus
-- "a salesman's invoice is dated today".
create or replace function public.confirm_order(p_order_id uuid, p_override_credit boolean default false, p_override_stock boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_order  public.orders%rowtype;
  v_ret    public.retailers%rowtype;
  v_state  char(2);
  v_igst   boolean;
  v_inv    uuid;
  v_short  text;
  v_out    numeric;
  v_date   date := (now() at time zone 'Asia/Kolkata')::date;
  v_cg     numeric;
  v_sg     numeric;
  v_ig     numeric;
begin
  if not public.has_role('super_admin', 'manager', 'billing') then
    -- 0049: a salesman invoices his own quotation, on today's date, without overrides
    if not (public.has_role('salesman')
            and exists (select 1 from public.orders o where o.id = p_order_id
                          and (o.salesman_id = auth.uid() or o.created_by = auth.uid()))) then
      raise exception 'Only office staff can confirm invoices' using errcode = '42501';
    end if;
    if not coalesce((select salesman_can_invoice from public.company_settings limit 1), true) then
      raise exception 'Invoices are made by the office. Your quotation is with them.' using errcode = '42501', hint = 'SALESMAN_INVOICE_OFF';
    end if;
    if p_override_credit or p_override_stock then
      raise exception 'Only a Manager can invoice past the stock or credit limit. Leave it as a quotation for the office.' using errcode = '42501';
    end if;
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  select id into v_inv from public.invoices where order_id = p_order_id;
  if v_inv is not null then return v_inv; end if;          -- already invoiced: no duplicate
  if v_order.status <> 'quotation' then
    raise exception 'This order is % and cannot be invoiced', v_order.status using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.order_lines where order_id = p_order_id) then
    raise exception 'The order has no products' using errcode = 'P0001';
  end if;

  select * into v_ret from public.retailers where id = v_order.retailer_id;
  if v_ret.status in ('blocked', 'inactive', 'on_hold') then
    raise exception 'Retailer account is %. Change the account status before invoicing.', v_ret.status using errcode = 'P0001';
  end if;

  -- Lock products (fixed order avoids deadlocks), then check availability.
  perform 1 from public.products where id in (select product_id from public.order_lines where order_id = p_order_id)
   order by id for update;
  select string_agg(format('%s (needed %s, available %s)', p.name, trim_scale(l.need),
                           trim_scale(public.product_available(l.product_id))), '; ' order by p.name)
    into v_short
    from (select product_id, sum(qty) as need from public.order_lines where order_id = p_order_id group by product_id) l
    join public.products p on p.id = l.product_id
   where public.product_available(l.product_id) < l.need;
  if v_short is not null and not (p_override_stock and public.has_role('super_admin', 'manager')) then
    raise exception 'Not enough stock: %', v_short using errcode = 'P0001', hint = 'STOCK_SHORT';
  end if;

  -- Credit limit (0 = no limit). The shop's credit is spent on this invoice
  -- straight away, so it counts against what is owed.
  if v_ret.credit_limit > 0 then
    select coalesce(sum(public.invoice_open_amount(id)), 0) into v_out
      from public.invoices where retailer_id = v_ret.id and status = 'issued';
    v_out := v_out - public.shop_credit(v_ret.id);
    if v_out + v_order.grand_total > v_ret.credit_limit
       and not (p_override_credit and public.has_role('super_admin', 'manager')) then
      raise exception 'Credit limit exceeded: outstanding ₹%, this invoice ₹%, limit ₹%',
        trim_scale(v_out), trim_scale(v_order.grand_total), trim_scale(v_ret.credit_limit)
        using errcode = 'P0001', hint = 'CREDIT_LIMIT';
    end if;
  end if;

  select coalesce(state_code, '27') into v_state from public.company_settings where id = 1;
  v_igst := v_ret.billing_state_code <> v_state;
  select coalesce(sum(case when v_igst then 0 else round(tax_amount / 2, 2) end), 0),
         coalesce(sum(case when v_igst then 0 else tax_amount - round(tax_amount / 2, 2) end), 0),
         coalesce(sum(case when v_igst then tax_amount else 0 end), 0)
    into v_cg, v_sg, v_ig
    from public.order_lines where order_id = p_order_id;

  insert into public.invoices (
    invoice_no, fy, order_id, retailer_id, invoice_date, credit_days, due_date, place_of_supply, is_igst,
    retailer_snapshot, subtotal, discount_total, taxable_total, cgst_total, sgst_total, igst_total,
    round_off, grand_total, created_by)
  values (
    public.brand_document_number(v_order.brand_id, 'INV', v_date), public.fy_label(v_date), p_order_id, v_ret.id, v_date,
    v_order.credit_days, v_date + v_order.credit_days, v_ret.billing_state_code, v_igst,
    jsonb_build_object(
      'code', v_ret.code, 'shop_name', v_ret.shop_name, 'owner_name', v_ret.owner_name, 'mobile', v_ret.mobile,
      'gstin', v_ret.gstin, 'billing_address', v_ret.billing_address, 'billing_city', v_ret.billing_city,
      'billing_pincode', v_ret.billing_pincode, 'state_code', v_ret.billing_state_code,
      'delivery_address', coalesce(v_ret.delivery_address, v_ret.billing_address),
      'delivery_city', coalesce(v_ret.delivery_city, v_ret.billing_city),
      'delivery_pincode', coalesce(v_ret.delivery_pincode, v_ret.billing_pincode)),
    v_order.subtotal, v_order.discount_total, v_order.taxable_total, v_cg, v_sg, v_ig,
    v_order.round_off, v_order.grand_total, auth.uid())
  returning id into v_inv;

  insert into public.invoice_lines (invoice_id, line_no, product_id, product_name, sku, hsn_code, unit_code, qty,
    unit_price, price_mode, discount_pct, discount_amount, taxable_value, gst_rate, cgst, sgst, igst, line_total, unit_cost)
  select v_inv, l.line_no, l.product_id, p.name, p.sku, p.hsn_code, p.unit_code, l.qty,
         l.unit_price, l.price_mode, l.discount_pct, l.discount_amount, l.taxable_value, l.gst_rate,
         case when v_igst then 0 else round(l.tax_amount / 2, 2) end,
         case when v_igst then 0 else l.tax_amount - round(l.tax_amount / 2, 2) end,
         case when v_igst then l.tax_amount else 0 end,
         l.line_total, round(public.product_avg_cost(l.product_id), 4)
    from public.order_lines l join public.products p on p.id = l.product_id
   where l.order_id = p_order_id
   order by l.line_no;

  update public.orders set status = 'invoiced' where id = p_order_id;

  -- Use any advance / unallocated money the retailer already paid.
  perform public.allocate_unallocated(v_ret.id);
  return v_inv;
end $$;


-- -----------------------------------------------------------------------------
-- 4. Day / week / month progress against the target
-- -----------------------------------------------------------------------------
-- Working days: Monday to Saturday.
create or replace function public.working_days(p_from date, p_to date)
returns integer language sql immutable set search_path = public as $$
  select coalesce(count(*)::integer, 0)
    from generate_series(p_from, p_to, interval '1 day') d
   where p_from <= p_to and extract(isodow from d) <> 7
$$;

-- Read with the caller's own permissions (a salesman sees his own figures,
-- a manager anyone's); the notification triggers call it as the fenced owner.
create or replace function public.salesman_progress(p_salesman uuid default null, p_day date default null)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_s     uuid := coalesce(p_salesman, auth.uid());
  v_day   date := coalesce(p_day, (now() at time zone 'Asia/Kolkata')::date);
  v_ms    date := date_trunc('month', v_day)::date;
  v_t     record;
  v_ps    date; v_pe date;
  v_wd    integer;
  v_ws    date := v_day - (extract(isodow from v_day)::integer - 1);
  v_wwd   integer;
  v_dsal  numeric; v_dcol numeric;
  v_sales jsonb; v_coll jsonb; v_vis record;
begin
  if v_s is null then return null; end if;
  if v_s is distinct from auth.uid() and auth.uid() is not null and not public.has_role('super_admin', 'manager', 'billing') then
    raise exception 'You can see only your own progress' using errcode = '42501';
  end if;
  select period_start, period_end, sales_target, collection_target, daily_sales_target, daily_collection_target
    into v_t
    from public.targets
   where salesman_id = v_s and period_start <= v_day and period_end >= v_day
   order by created_at desc limit 1;
  v_ps := coalesce(v_t.period_start, v_ms);
  v_pe := coalesce(v_t.period_end, (v_ms + interval '1 month' - interval '1 day')::date);
  v_wd := greatest(public.working_days(v_ps, v_pe), 1);
  v_wwd := public.working_days(greatest(v_ws, v_ps), least(v_ws + 6, v_pe));
  v_dsal := coalesce(v_t.daily_sales_target, round(coalesce(v_t.sales_target, 0) / v_wd, 0));
  v_dcol := coalesce(v_t.daily_collection_target, round(coalesce(v_t.collection_target, 0) / v_wd, 0));

  -- invoiced sales of his orders (with GST, as on the bill)
  select jsonb_build_object(
           'day',   coalesce(sum(i.grand_total) filter (where i.invoice_date = v_day), 0),
           'week',  coalesce(sum(i.grand_total) filter (where i.invoice_date >= greatest(v_ws, v_ps)), 0),
           'month', coalesce(sum(i.grand_total) filter (where i.invoice_date >= v_ps), 0))
    into v_sales
    from public.invoices i join public.orders o on o.id = i.order_id
   where o.salesman_id = v_s and i.status = 'issued'
     and i.invoice_date between least(v_ps, v_ws) and v_day;

  -- money he collected (verified or still with him; cheques once entered)
  select jsonb_build_object(
           'day',   coalesce(sum(p.amount) filter (where p.payment_date = v_day), 0),
           'week',  coalesce(sum(p.amount) filter (where p.payment_date >= greatest(v_ws, v_ps)), 0),
           'month', coalesce(sum(p.amount) filter (where p.payment_date >= v_ps), 0))
    into v_coll
    from public.payments p
   where p.collected_by = v_s and p.status in ('received', 'cheque_pending')
     and p.payment_date between least(v_ps, v_ws) and v_day;

  select count(*) filter (where status not in ('rescheduled', 'cancelled')) as planned,
         count(*) filter (where status = 'completed') as visited,
         count(*) filter (where status = 'missed') as missed
    into v_vis
    from public.visits where salesman_id = v_s and planned_date = v_day;

  return jsonb_build_object(
    'day', v_day,
    'has_target', v_t.sales_target is not null,
    'period_start', v_ps, 'period_end', v_pe,
    'working_days', v_wd,
    'working_days_left', public.working_days(v_day, v_pe),
    'week_start', greatest(v_ws, v_ps), 'week_end', least(v_ws + 6, v_pe),
    'daily',   jsonb_build_object('sales_target', v_dsal, 'sales', v_sales -> 'day',
                                  'collection_target', v_dcol, 'collection', v_coll -> 'day',
                                  'visits_planned', v_vis.planned, 'visits_done', v_vis.visited, 'visits_missed', v_vis.missed),
    'weekly',  jsonb_build_object('sales_target', v_dsal * v_wwd, 'sales', v_sales -> 'week',
                                  'collection_target', v_dcol * v_wwd, 'collection', v_coll -> 'week'),
    'monthly', jsonb_build_object('sales_target', coalesce(v_t.sales_target, 0), 'sales', v_sales -> 'month',
                                  'collection_target', coalesce(v_t.collection_target, 0), 'collection', v_coll -> 'month'));
end $$;
revoke all on function public.salesman_progress(uuid, date) from public, anon;
grant execute on function public.salesman_progress(uuid, date) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. One phone at a time
-- -----------------------------------------------------------------------------
create table public.device_sessions (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id),
  user_id        uuid not null,
  session_id     text not null check (length(session_id) between 1 and 100),
  device_label   text check (device_label is null or length(device_label) <= 120),
  created_at     timestamptz not null default now(),
  last_seen_at   timestamptz not null default now(),
  ended_at       timestamptz,
  end_reason     text check (end_reason in ('signed_out', 'replaced', 'reset')),
  ended_by       uuid,
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references public.tenant_members (tenant_id, user_id) on delete cascade,
  check ((ended_at is null) = (end_reason is null))
);
create unique index device_sessions_one_active on public.device_sessions (tenant_id, user_id) where ended_at is null;
create unique index device_sessions_session on public.device_sessions (tenant_id, user_id, session_id);

create trigger aa_tenant_stamp before insert or update of tenant_id on public.device_sessions
  for each row execute function public.tenant_stamp();

alter table public.device_sessions enable row level security;
create policy definer_tenant_fence on public.device_sessions for all to app_definer
  using (tenant_id = (select public.current_tenant_id()))
  with check (tenant_id = (select public.current_tenant_id()));
create policy device_sessions_select on public.device_sessions for select to authenticated
  using (tenant_id = (select public.current_tenant_id())
         and (user_id = (select auth.uid()) or (select public.has_role('super_admin', 'manager'))));
revoke all on public.device_sessions from anon;
revoke insert, update, delete, truncate on public.device_sessions from authenticated;
grant select on public.device_sessions to authenticated;
grant all on public.device_sessions to app_definer;

-- The sign-in (Supabase session) this request was made with.
create or replace function public.current_auth_session()
returns text language sql stable set search_path = public as $$
  select coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id',
    nullif(current_setting('request.jwt.claim.session_id', true), ''))
$$;
revoke all on function public.current_auth_session() from public, anon;
grant execute on function public.current_auth_session() to authenticated;

-- Where this sign-in stands. Only salesmen are held to one phone.
--   ok        this is the phone in use (claimed now if nobody else was)
--   other     another phone is in use: ask before taking over (device_claim)
--   replaced  this sign-in was ended by another phone or by the office
create or replace function public.device_check(p_label text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_sid  text := public.current_auth_session();
  v_mine public.device_sessions%rowtype;
  v_act  public.device_sessions%rowtype;
begin
  if v_uid is null or not public.is_active_user() then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if v_sid is null or not public.has_role('salesman') then
    return jsonb_build_object('status', 'ok');
  end if;
  select * into v_mine from public.device_sessions where user_id = v_uid and session_id = v_sid;
  if found then
    if v_mine.ended_at is null then
      if v_mine.last_seen_at < now() - interval '2 minutes' then
        update public.device_sessions set last_seen_at = now() where id = v_mine.id;
      end if;
      return jsonb_build_object('status', 'ok');
    end if;
    select * into v_act from public.device_sessions where user_id = v_uid and ended_at is null;
    return jsonb_build_object('status', 'replaced', 'reason', v_mine.end_reason,
                              'device', v_act.device_label, 'at', v_mine.ended_at);
  end if;
  select * into v_act from public.device_sessions where user_id = v_uid and ended_at is null;
  if not found then
    insert into public.device_sessions (user_id, session_id, device_label)
    values (v_uid, v_sid, left(nullif(trim(p_label), ''), 120))
    on conflict do nothing;
    if found then return jsonb_build_object('status', 'ok', 'claimed', true); end if;
    select * into v_act from public.device_sessions where user_id = v_uid and ended_at is null;
  end if;
  return jsonb_build_object('status', 'other', 'device', v_act.device_label, 'last_seen', v_act.last_seen_at, 'since', v_act.created_at);
end $$;
revoke all on function public.device_check(text) from public, anon;
grant execute on function public.device_check(text) to authenticated;

-- Take over: the other phone's sign-in ends now; this one becomes the phone in use.
create or replace function public.device_claim(p_label text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_sid text := public.current_auth_session();
begin
  if v_uid is null or not public.is_active_user() then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if v_sid is null or not public.has_role('salesman') then return; end if;
  if exists (select 1 from public.device_sessions where user_id = v_uid and session_id = v_sid and ended_at is not null) then
    raise exception 'This sign-in has ended. Sign in again.' using errcode = '42501', hint = 'SESSION_ENDED';
  end if;
  perform pg_advisory_xact_lock(hashtext('device:' || v_uid::text));
  update public.device_sessions
     set ended_at = now(), end_reason = 'replaced', ended_by = v_uid
   where user_id = v_uid and ended_at is null and session_id <> v_sid;
  insert into public.device_sessions (user_id, session_id, device_label)
  values (v_uid, v_sid, left(nullif(trim(p_label), ''), 120))
  on conflict (tenant_id, user_id, session_id) do update set last_seen_at = now();
end $$;
revoke all on function public.device_claim(text) from public, anon;
grant execute on function public.device_claim(text) to authenticated;

-- Signing out frees the phone slot.
create or replace function public.device_sign_out()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return; end if;
  update public.device_sessions
     set ended_at = now(), end_reason = 'signed_out', ended_by = auth.uid()
   where user_id = auth.uid() and session_id = public.current_auth_session() and ended_at is null;
end $$;
revoke all on function public.device_sign_out() from public, anon;
grant execute on function public.device_sign_out() to authenticated;

-- The office ends a salesman's phone sign-in (lost phone, new phone).
create or replace function public.device_reset(p_user uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  if not public.has_role('super_admin', 'manager') then
    raise exception 'Only a Manager can sign a phone out' using errcode = '42501';
  end if;
  update public.device_sessions
     set ended_at = now(), end_reason = 'reset', ended_by = auth.uid()
   where user_id = p_user and ended_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.device_reset(uuid) from public, anon;
grant execute on function public.device_reset(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. Notifications
-- -----------------------------------------------------------------------------
create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id),
  user_id     uuid not null,
  kind        text not null check (length(kind) between 1 and 40),
  title       text not null check (length(title) between 1 and 120),
  body        text check (body is null or length(body) <= 300),
  url         text check (url is null or (url like '/%' and length(url) <= 200)),
  tone        text not null default 'info' check (tone in ('info', 'success', 'warning', 'danger', 'celebrate')),
  dedupe_key  text check (dedupe_key is null or length(dedupe_key) <= 120),
  created_at  timestamptz not null default now(),
  read_at     timestamptz,
  pushed_at   timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references public.tenant_members (tenant_id, user_id) on delete cascade
);
create unique index notifications_dedupe on public.notifications (tenant_id, user_id, dedupe_key) where dedupe_key is not null;
create index notifications_user_idx on public.notifications (user_id, created_at desc);
create index notifications_unpushed_idx on public.notifications (created_at) where pushed_at is null;

create trigger aa_tenant_stamp before insert or update of tenant_id on public.notifications
  for each row execute function public.tenant_stamp();

alter table public.notifications enable row level security;
create policy definer_tenant_fence on public.notifications for all to app_definer
  using (tenant_id = (select public.current_tenant_id()))
  with check (tenant_id = (select public.current_tenant_id()));
create policy notifications_select on public.notifications for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and user_id = (select auth.uid()));
revoke all on public.notifications from anon;
revoke insert, update, delete, truncate on public.notifications from authenticated;
grant select on public.notifications to authenticated;
grant all on public.notifications to app_definer;

create table public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id),
  user_id     uuid not null,
  endpoint    text not null check (endpoint like 'https://%' and length(endpoint) <= 1000),
  p256dh      text not null check (length(p256dh) <= 200),
  auth        text not null check (length(auth) <= 100),
  user_agent  text check (user_agent is null or length(user_agent) <= 300),
  created_at  timestamptz not null default now(),
  last_ok_at  timestamptz,
  failures    integer not null default 0,
  unique (tenant_id, id),
  unique (tenant_id, endpoint),
  foreign key (tenant_id, user_id) references public.tenant_members (tenant_id, user_id) on delete cascade
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);
create trigger aa_tenant_stamp before insert or update of tenant_id on public.push_subscriptions
  for each row execute function public.tenant_stamp();
alter table public.push_subscriptions enable row level security;
create policy definer_tenant_fence on public.push_subscriptions for all to app_definer
  using (tenant_id = (select public.current_tenant_id()))
  with check (tenant_id = (select public.current_tenant_id()));
create policy push_subscriptions_select on public.push_subscriptions for select to authenticated
  using (tenant_id = (select public.current_tenant_id()) and user_id = (select auth.uid()));
revoke all on public.push_subscriptions from anon;
revoke insert, update, delete, truncate on public.push_subscriptions from authenticated;
grant select on public.push_subscriptions to authenticated;
grant all on public.push_subscriptions to app_definer;

-- This phone wants pushes for the signed-in person (a phone moves to whoever signs in on it).
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_active_user() then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (tenant_id, endpoint) do update
     set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
         user_agent = excluded.user_agent, failures = 0;
end $$;
revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;

create or replace function public.delete_push_subscription(p_endpoint text)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
end $$;
revoke all on function public.delete_push_subscription(text) from public, anon;
grant execute on function public.delete_push_subscription(text) to authenticated;

-- Mark read: the given ones, or all of mine when none are given.
create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.notifications set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
end $$;
revoke all on function public.mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;

-- Internal: write one notification (never twice for the same dedupe key).
create or replace function public.notify(p_tenant uuid, p_user uuid, p_kind text, p_title text, p_body text,
                                         p_url text, p_tone text default 'info', p_dedupe text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_tenant is null then return; end if;
  if not exists (select 1 from public.tenant_members where tenant_id = p_tenant and user_id = p_user and is_active) then return; end if;
  insert into public.notifications (tenant_id, user_id, kind, title, body, url, tone, dedupe_key)
  values (p_tenant, p_user, p_kind, left(p_title, 120), left(p_body, 300), p_url, coalesce(p_tone, 'info'), p_dedupe)
  on conflict do nothing;
end $$;
revoke all on function public.notify(uuid, uuid, text, text, text, text, text, text) from public, anon, authenticated;

-- "Send me a test notification" (phone settings): proves pushes reach this phone.
create or replace function public.notify_me_test()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_active_user() then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  perform public.notify(public.current_tenant_id(), auth.uid(), 'test', 'Notifications are on 🔔',
    'This is how you will hear about targets, approvals and orders.', '/m/notifications', 'success',
    'test:' || to_char(now(), 'YYYYMMDDHH24MI'));
end $$;
revoke all on function public.notify_me_test() from public, anon;
grant execute on function public.notify_me_test() to authenticated;

create or replace function public.inr_text(p numeric)
returns text language sql immutable set search_path = public as $$
  select '₹' || case
    when abs(round(p)) < 1000 then round(p)::text
    else regexp_replace(
           regexp_replace(round(abs(p))::text, '(\d)(?=(\d{2})+\d{3}$)', '\1,', 'g'),
           '(\d)(\d{3})$', '\1,\2') end
$$;

-- Target-hit checks for one salesman on one day (called after a sale or a collection).
create or replace function public.notify_targets(p_tenant uuid, p_salesman uuid, p_day date)
returns void language plpgsql security definer set search_path = public as $$
declare
  v jsonb;
  d jsonb; w jsonb; m jsonb;
begin
  if p_salesman is null then return; end if;
  if not exists (select 1 from public.tenant_members where tenant_id = p_tenant and user_id = p_salesman and role = 'salesman' and is_active) then
    return;
  end if;
  v := public.salesman_progress(p_salesman, p_day);
  d := v -> 'daily'; w := v -> 'weekly'; m := v -> 'monthly';
  if (d ->> 'sales_target')::numeric > 0 and (d ->> 'sales')::numeric >= (d ->> 'sales_target')::numeric then
    perform public.notify(p_tenant, p_salesman, 'target_sales_day', 'Today''s sales target hit! 🎯',
      format('%s sold today against %s. Keep going!', public.inr_text((d ->> 'sales')::numeric), public.inr_text((d ->> 'sales_target')::numeric)),
      '/m', 'celebrate', 'target:sales:day:' || p_day);
  end if;
  if (d ->> 'collection_target')::numeric > 0 and (d ->> 'collection')::numeric >= (d ->> 'collection_target')::numeric then
    perform public.notify(p_tenant, p_salesman, 'target_collection_day', 'Today''s collection target hit! 💰',
      format('%s collected today against %s.', public.inr_text((d ->> 'collection')::numeric), public.inr_text((d ->> 'collection_target')::numeric)),
      '/m', 'celebrate', 'target:collection:day:' || p_day);
  end if;
  if (w ->> 'sales_target')::numeric > 0 and (w ->> 'sales')::numeric >= (w ->> 'sales_target')::numeric then
    perform public.notify(p_tenant, p_salesman, 'target_sales_week', 'Weekly sales target hit! 🏆',
      format('%s this week against %s.', public.inr_text((w ->> 'sales')::numeric), public.inr_text((w ->> 'sales_target')::numeric)),
      '/m', 'celebrate', 'target:sales:week:' || (v ->> 'week_start'));
  end if;
  if (w ->> 'collection_target')::numeric > 0 and (w ->> 'collection')::numeric >= (w ->> 'collection_target')::numeric then
    perform public.notify(p_tenant, p_salesman, 'target_collection_week', 'Weekly collection target hit! 🏆',
      format('%s collected this week against %s.', public.inr_text((w ->> 'collection')::numeric), public.inr_text((w ->> 'collection_target')::numeric)),
      '/m', 'celebrate', 'target:collection:week:' || (v ->> 'week_start'));
  end if;
  if (m ->> 'sales_target')::numeric > 0 and (m ->> 'sales')::numeric >= (m ->> 'sales_target')::numeric then
    perform public.notify(p_tenant, p_salesman, 'target_sales_month', 'Monthly sales target hit! 🥇',
      format('%s this month against %s. Brilliant work!', public.inr_text((m ->> 'sales')::numeric), public.inr_text((m ->> 'sales_target')::numeric)),
      '/m/incentive', 'celebrate', 'target:sales:month:' || (v ->> 'period_start'));
  end if;
  if (m ->> 'collection_target')::numeric > 0 and (m ->> 'collection')::numeric >= (m ->> 'collection_target')::numeric then
    perform public.notify(p_tenant, p_salesman, 'target_collection_month', 'Monthly collection target hit! 🥇',
      format('%s collected this month against %s.', public.inr_text((m ->> 'collection')::numeric), public.inr_text((m ->> 'collection_target')::numeric)),
      '/m/incentive', 'celebrate', 'target:collection:month:' || (v ->> 'period_start'));
  end if;
end $$;
revoke all on function public.notify_targets(uuid, uuid, date) from public, anon, authenticated;

-- Triggers --------------------------------------------------------------------
create or replace function public.notify_on_invoice()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_sm uuid;
begin
  if new.status <> 'issued' or new.is_opening then return null; end if;
  select salesman_id into v_sm from public.orders where id = new.order_id;
  if v_sm is not null and new.invoice_date = (now() at time zone 'Asia/Kolkata')::date then
    perform public.notify_targets(new.tenant_id, v_sm, new.invoice_date);
  end if;
  return null;
end $$;
create trigger zz_notify_on_invoice after insert on public.invoices
  for each row execute function public.notify_on_invoice();

create or replace function public.notify_on_order()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_shop text; v_inv record; v_no text := split_part(new.order_no, '/', -1);
begin
  if new.salesman_id is null or new.status = old.status then return null; end if;
  select shop_name into v_shop from public.retailers where id = new.retailer_id;
  if new.status = 'invoiced' then
    select invoice_no, created_by, grand_total into v_inv from public.invoices where order_id = new.id;
    if v_inv.created_by is distinct from new.salesman_id then
      perform public.notify(new.tenant_id, new.salesman_id, 'order_invoiced', 'Invoice made: ' || v_shop,
        format('Your order %s is now invoice %s · %s', v_no, split_part(v_inv.invoice_no, '/', -1), public.inr_text(v_inv.grand_total)),
        '/m/orders/' || new.id, 'success', 'order:invoiced:' || new.id);
    end if;
  elsif new.status = 'dispatched' then
    perform public.notify(new.tenant_id, new.salesman_id, 'order_dispatched', 'Dispatched: ' || v_shop,
      format('Order %s (%s) left the warehouse.', v_no, public.inr_text(new.grand_total)),
      '/m/orders/' || new.id, 'info', 'order:dispatched:' || new.id);
  elsif new.status = 'delivered' then
    perform public.notify(new.tenant_id, new.salesman_id, 'order_delivered', 'Delivered: ' || v_shop,
      format('Order %s was delivered.', v_no),
      '/m/orders/' || new.id, 'success', 'order:delivered:' || new.id);
  elsif new.status = 'cancelled' and auth.uid() is distinct from new.salesman_id then
    perform public.notify(new.tenant_id, new.salesman_id, 'order_cancelled', 'Order cancelled: ' || v_shop,
      format('Order %s was cancelled by the office%s', v_no, coalesce(': ' || nullif(trim(new.cancel_reason), ''), '.')),
      '/m/orders/' || new.id, 'warning', 'order:cancelled:' || new.id);
  end if;
  return null;
end $$;
create trigger zz_notify_on_order after update of status on public.orders
  for each row execute function public.notify_on_order();

create or replace function public.notify_on_payment()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_shop text;
begin
  if new.collected_by is null then return null; end if;
  if tg_op = 'INSERT' then
    if new.status in ('received', 'cheque_pending') and new.payment_date = (now() at time zone 'Asia/Kolkata')::date then
      perform public.notify_targets(new.tenant_id, new.collected_by, new.payment_date);
    end if;
    return null;
  end if;
  select shop_name into v_shop from public.retailers where id = new.retailer_id;
  if old.verified_at is null and new.verified_at is not null and new.status in ('received', 'cheque_pending')
     and auth.uid() is distinct from new.collected_by then
    perform public.notify(new.tenant_id, new.collected_by, 'collection_verified', 'Collection verified ✅',
      format('%s from %s (%s) is verified by the office.', public.inr_text(new.amount), v_shop, new.receipt_no),
      '/m/collections', 'success', 'payment:verified:' || new.id);
  elsif old.status <> 'cancelled' and new.status = 'cancelled' and coalesce(new.notes, '') like '%Rejected at verification%' then
    perform public.notify(new.tenant_id, new.collected_by, 'collection_rejected', 'Collection rejected',
      format('%s from %s was rejected by the office. Tap to see why.', public.inr_text(new.amount), v_shop),
      '/m/collections', 'danger', 'payment:rejected:' || new.id);
  end if;
  return null;
end $$;
create trigger zz_notify_on_payment after insert or update of verified_at, status on public.payments
  for each row execute function public.notify_on_payment();

create or replace function public.notify_on_expense()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_cat text; v_amt numeric := coalesce(new.approved_amount, new.amount);
begin
  select name into v_cat from public.expense_categories where id = new.category_id;
  if new.status is distinct from old.status and new.reviewed_by is not null and new.reviewed_by <> new.employee_id then
    if new.status = 'approved' then
      perform public.notify(new.tenant_id, new.employee_id, 'expense_approved', 'Expense approved ✅',
        format('%s · %s%s', public.inr_text(v_amt), v_cat,
               case when new.approved_amount is not null and new.approved_amount < new.amount
                    then format(' (claimed %s)', public.inr_text(new.amount)) else '' end),
        '/m/expenses', 'success', 'expense:approved:' || new.id);
    elsif new.status = 'rejected' then
      perform public.notify(new.tenant_id, new.employee_id, 'expense_rejected', 'Expense rejected',
        format('%s · %s%s', public.inr_text(new.amount), v_cat, coalesce(' — ' || nullif(trim(new.rejection_reason), ''), '')),
        '/m/expenses', 'danger', 'expense:rejected:' || new.id);
    elsif new.status = 'returned' then
      perform public.notify(new.tenant_id, new.employee_id, 'expense_returned', 'Expense sent back for correction',
        format('%s · %s%s', public.inr_text(new.amount), v_cat, coalesce(' — ' || nullif(trim(new.rejection_reason), ''), '')),
        '/m/expenses', 'warning', 'expense:returned:' || new.id || ':' || extract(epoch from now())::bigint);
    end if;
  end if;
  if new.reimbursed_amount > coalesce(old.reimbursed_amount, 0) then
    perform public.notify(new.tenant_id, new.employee_id, 'expense_reimbursed', 'Expense paid to you 💸',
      format('%s paid for %s · %s', public.inr_text(new.reimbursed_amount - coalesce(old.reimbursed_amount, 0)), v_cat, coalesce(new.expense_no, '')),
      '/m/expenses', 'success', 'expense:reimbursed:' || new.id || ':' || new.reimbursed_amount);
  end if;
  return null;
end $$;
create trigger zz_notify_on_expense after update on public.expenses
  for each row execute function public.notify_on_expense();

create or replace function public.notify_on_visit()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_left integer; v_done integer;
begin
  if new.status is not distinct from old.status or new.status not in ('completed', 'missed') then return null; end if;
  if new.planned_date <> (now() at time zone 'Asia/Kolkata')::date then return null; end if;
  select count(*) filter (where status in ('planned', 'in_progress')), count(*) filter (where status = 'completed')
    into v_left, v_done
    from public.visits where salesman_id = new.salesman_id and planned_date = new.planned_date
     and status not in ('rescheduled', 'cancelled');
  if v_left = 0 and v_done > 0 then
    perform public.notify(new.tenant_id, new.salesman_id, 'visits_done', 'All visits done today 🎉',
      format('You visited %s shop%s on today''s route.', v_done, case when v_done = 1 then '' else 's' end),
      '/m/route', 'celebrate', 'visits:day:' || new.planned_date);
  end if;
  return null;
end $$;
create trigger zz_notify_on_visit after update of status on public.visits
  for each row execute function public.notify_on_visit();

-- Trigger functions are never called through the API.
revoke all on function public.notify_on_invoice(), public.notify_on_order(), public.notify_on_payment(),
  public.notify_on_expense(), public.notify_on_visit() from public, anon, authenticated;

-- Scheduled: the server's daily jobs call this once per business.
--   morning  today's plan and targets
--   evening  what is left to hit today's targets and visits
create or replace function public.scheduled_notifications(p_tenant uuid, p_kind text)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
  v_n   integer := 0;
  s     record;
  v     jsonb; d jsonb;
  v_ds numeric; v_dc numeric; v_s numeric; v_c numeric; v_vp integer; v_vd integer;
  v_parts text[];
begin
  if p_kind not in ('morning', 'evening') then raise exception 'Unknown kind' using errcode = '22023'; end if;
  if auth.uid() is not null then raise exception 'Server only' using errcode = '42501'; end if;
  perform set_config('app.tenant_id', p_tenant::text, true);
  if extract(isodow from v_day) = 7 then return 0; end if;   -- Sunday off
  if p_kind = 'morning' then
    -- make today's visit lists first, as opening the route would
    begin
      perform public.generate_route_visits(v_day, null);
    exception when others then null;   -- planning is best effort here
    end;
  end if;
  for s in select m.user_id from public.tenant_members m where m.tenant_id = p_tenant and m.role = 'salesman' and m.is_active loop
    v := public.salesman_progress(s.user_id, v_day);
    d := v -> 'daily';
    v_ds := (d ->> 'sales_target')::numeric; v_dc := (d ->> 'collection_target')::numeric;
    v_s := (d ->> 'sales')::numeric; v_c := (d ->> 'collection')::numeric;
    v_vp := (d ->> 'visits_planned')::integer; v_vd := (d ->> 'visits_done')::integer;
    v_parts := array[]::text[];
    if p_kind = 'morning' then
      if v_vp > 0 then v_parts := v_parts || format('%s shop%s on your route', v_vp, case when v_vp = 1 then '' else 's' end); end if;
      if v_ds > 0 then v_parts := v_parts || format('sell %s', public.inr_text(v_ds)); end if;
      if v_dc > 0 then v_parts := v_parts || format('collect %s', public.inr_text(v_dc)); end if;
      continue when cardinality(v_parts) = 0;
      perform public.notify(p_tenant, s.user_id, 'morning_plan', 'Good morning! Today''s plan ☀️',
        'Today: ' || array_to_string(v_parts, ' · '), '/m', 'info', 'morning:' || v_day);
    else
      if v_ds > 0 and v_s < v_ds then v_parts := v_parts || format('%s more sales', public.inr_text(v_ds - v_s)); end if;
      if v_dc > 0 and v_c < v_dc then v_parts := v_parts || format('%s more collection', public.inr_text(v_dc - v_c)); end if;
      if v_vp > v_vd + (d ->> 'visits_missed')::integer then
        v_parts := v_parts || format('%s shop%s to visit', v_vp - v_vd - (d ->> 'visits_missed')::integer,
                                     case when v_vp - v_vd - (d ->> 'visits_missed')::integer = 1 then '' else 's' end);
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
grant execute on function public.scheduled_notifications(uuid, text) to service_role;

-- -----------------------------------------------------------------------------
-- 7. Owners: the definer functions run inside the tenant fence
-- -----------------------------------------------------------------------------
grant create on schema public to app_definer;
alter function public.device_check(text) owner to app_definer;
alter function public.device_claim(text) owner to app_definer;
alter function public.device_sign_out() owner to app_definer;
alter function public.device_reset(uuid) owner to app_definer;
alter function public.save_push_subscription(text, text, text, text) owner to app_definer;
alter function public.delete_push_subscription(text) owner to app_definer;
alter function public.mark_notifications_read(uuid[]) owner to app_definer;
alter function public.notify(uuid, uuid, text, text, text, text, text, text) owner to app_definer;
alter function public.notify_me_test() owner to app_definer;
alter function public.notify_targets(uuid, uuid, date) owner to app_definer;
alter function public.notify_on_invoice() owner to app_definer;
alter function public.notify_on_order() owner to app_definer;
alter function public.notify_on_payment() owner to app_definer;
alter function public.notify_on_expense() owner to app_definer;
alter function public.notify_on_visit() owner to app_definer;
alter function public.scheduled_notifications(uuid, text) owner to app_definer;
revoke create on schema public from app_definer;

-- -----------------------------------------------------------------------------
-- 8. Checks
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
               and pg_get_userbyid(p.proowner) <> 'app_definer'
               and p.proname not in (select * from public.platform_definer_allowlist())) then
    raise exception '0049 check failed: owner-rights function outside the fence';
  end if;
  if exists (select 1 from public.notifications) or exists (select 1 from public.device_sessions)
     or exists (select 1 from public.push_subscriptions) then
    raise exception '0049 check failed: a new table must start empty';
  end if;
  if public.working_days('2026-12-01', '2026-12-31') <> 27 then
    raise exception '0049 check failed: working days';
  end if;
  if public.inr_text(1234567) <> '₹12,34,567' or public.inr_text(950) <> '₹950' or public.inr_text(12000) <> '₹12,000' then
    raise exception '0049 check failed: rupee text %', public.inr_text(1234567);
  end if;
end $$;
