-- =============================================================================
-- Invoice date chosen at billing (0042)
--   1. no date: today, nothing logged (every existing caller)
--   2. refused: future, another financial year, before the brand's last
--      invoice, no reason; salesmen still can't confirm
--   3. today passed explicitly needs no reason
--   4. an earlier date (when the year and the brand's last invoice allow it):
--      invoice and due date follow, number in this year's series, logged
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);

insert into public.retailers (shop_name, mobile, billing_city, billing_state_code)
values ('Date Shop', '9311100003', 'Sangamner', '27');
create temp table dt (k text primary key, v uuid);
grant all on dt to authenticated;
insert into dt select 'shop', id from public.retailers where mobile = '9311100003';

-- one quotation per case; the Edit Charger from u3 has stock
create function pg_temp.quote() returns uuid language sql as $$
  select public.save_quotation(null, (select v from dt where k = 'shop'), 10, null,
           '[{"product_id":"30000000-0000-0000-0000-0000000000e1","qty":1}]'::jsonb) $$;

-- ---------- 1. no date ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$
declare v_i uuid;
begin
  v_i := public.confirm_order(pg_temp.quote());
  assert (select invoice_date = (now() at time zone 'Asia/Kolkata')::date
                 and due_date = (now() at time zone 'Asia/Kolkata')::date + 10
            from public.invoices where id = v_i), 'no date = today';
  insert into dt values ('first', v_i);
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from public.audit_log where table_name = 'invoice_date' and record_id = (select v from dt where k = 'first')::text),
    'nothing logged for today';
end $$;

-- ---------- 2. refused ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
set role authenticated;
do $$
declare v_o uuid := pg_temp.quote(); v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  begin
    perform public.confirm_order(v_o, false, false, v_today + 1, 'tomorrow');
    raise exception 'future date accepted';
  exception when raise_exception then if sqlerrm <> 'The invoice date cannot be in the future' then raise; end if;
  end;
  begin
    perform public.confirm_order(v_o, false, false, v_today - 400, 'last year');
    raise exception 'last year accepted';
  exception when raise_exception then if sqlerrm not like 'The invoice date must be in this financial year%' then raise; end if;
  end;
  -- the invoice made in step 1 is dated today, so any earlier date is before it
  begin
    perform public.confirm_order(v_o, false, false, v_today - 1, 'yesterday');
    raise exception 'dated before the brand''s last invoice';
  exception when raise_exception then
    if sqlerrm not like 'The last invoice of this brand is dated%' and sqlerrm not like 'The invoice date must be in this financial year%' then raise; end if;
  end;
  assert (select status from public.orders where id = v_o) = 'quotation', 'refusals leave the quotation as it was';
  -- today, given explicitly, needs no reason
  insert into dt values ('today', public.confirm_order(v_o, false, false, v_today, null));
  assert (select invoice_date from public.invoices where id = (select v from dt where k = 'today')) = v_today, 'explicit today';
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);  -- salesman
set role authenticated;
do $$
begin
  begin
    perform public.confirm_order((select id from public.orders where status = 'quotation' limit 1), false, false, null, null);
    raise exception 'salesman confirmed';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------- 4. an earlier date ----------
-- Make room: move this brand's invoices of this year two days back (only when
-- two days back is still this year).
do $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date; r record;
begin
  if public.fy_label(v_today - 2) <> public.fy_label(v_today) then
    raise notice 'u4: today is too close to 1 April for the earlier-date case; skipped';
    return;
  end if;
  -- test setup only: cancelled invoices count too and their guard refuses any
  -- change, so the triggers are bypassed for this one statement
  perform set_config('session_replication_role', 'replica', true);
  update public.invoices set invoice_date = v_today - 2, due_date = v_today - 2 + credit_days
   where brand_id = (select brand_id from public.products where id = '30000000-0000-0000-0000-0000000000e1')
     and not is_opening and fy = public.fy_label(v_today) and invoice_date > v_today - 2;
  perform set_config('session_replication_role', 'origin', true);
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date; v_o uuid; v_i uuid;
begin
  if public.fy_label(v_today - 2) <> public.fy_label(v_today) then return; end if;
  v_o := pg_temp.quote();
  begin
    perform public.confirm_order(v_o, false, false, v_today - 1, '  ');
    raise exception 'earlier date without a reason';
  exception when raise_exception then if sqlerrm not like 'Enter why the invoice is dated%' then raise; end if;
  end;
  v_i := public.confirm_order(v_o, false, false, v_today - 1, 'goods went yesterday, billed today');
  assert (select invoice_date = v_today - 1 and due_date = v_today + 9 and fy = public.fy_label(v_today)
                 and invoice_no like '%/' || public.fy_label(v_today) || '/%'
            from public.invoices where id = v_i), 'dated yesterday, due 10 days later, this year''s series';
  insert into dt values ('earlier', v_i);
end $$;
reset role;

do $$
declare v_i uuid := (select v from dt where k = 'earlier'); v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_i is null then return; end if;
  assert (select count(*) from public.audit_log where table_name = 'invoice_date' and record_id = v_i::text and action = 'INSERT'
            and (old_data ->> 'invoice_date')::date = v_today and (new_data ->> 'invoice_date')::date = v_today - 1
            and (new_data ->> 'at_billing')::boolean and new_data ->> 'reason' = 'goods went yesterday, billed today'
            and changed_by = '00000000-0000-0000-0000-000000000003') = 1, 'logged with who and why';
end $$;

select 'u4 invoice date at billing: all passed' as result;
