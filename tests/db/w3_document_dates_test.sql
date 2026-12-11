-- =============================================================================
-- Choosing the date of a quotation and an invoice when making it (0053)
--
--   1. the office (Billing here) dates a quotation any day up to today, also
--      when editing it; never in the future
--   2. a salesman's quotation is dated today; he cannot choose
--   3. confirm_order with a date: invoice date, due date and the number's
--      financial year follow it; logged as an 'invoice_date' change
--   4. no date: today, nothing logged; future date refused; a salesman's
--      invoice cannot be dated
-- Uses the users of m0 (manager 02, billing 03, Sachin 05).
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claims', '', false);

create temp table w3 (k text primary key, v uuid);
grant all on w3 to authenticated;

insert into public.retailers (id, code, shop_name, owner_name, mobile, billing_address, billing_city, billing_state_code, credit_days, salesman_id)
values ('20000000-0000-0000-0000-0000000000e9', 'W3-A', 'Dates Shop', 'A', '9822000991', 'Main road', 'Sangamner', '27', 15,
        '00000000-0000-0000-0000-000000000005');

-- ---------- 1. Billing dates a quotation ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$
declare v_o uuid; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  v_o := public.save_quotation(null, '20000000-0000-0000-0000-0000000000e9', 15, null,
           '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]', p_order_date => v_today - 10);
  assert (select order_date from public.orders where id = v_o) = v_today - 10, 'quotation dated 10 days back';
  insert into w3 values ('q1', v_o);

  perform public.save_quotation(v_o, '20000000-0000-0000-0000-0000000000e9', 15, null,
            '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":2}]', p_order_date => v_today - 3);
  assert (select order_date from public.orders where id = v_o) = v_today - 3, 'edit moves the date';

  perform public.save_quotation(v_o, '20000000-0000-0000-0000-0000000000e9', 15, null,
            '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":2}]');
  assert (select order_date from public.orders where id = v_o) = v_today - 3, 'edit without a date keeps it';

  begin
    perform public.save_quotation(null, '20000000-0000-0000-0000-0000000000e9', 15, null,
              '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]', p_order_date => v_today + 1);
    raise exception 'future quotation date accepted' using errcode = 'ZZ999';
  exception when sqlstate 'P0001' then null;
  end;

  v_o := public.save_quotation(null, '20000000-0000-0000-0000-0000000000e9', 15, null,
           '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]');
  assert (select order_date from public.orders where id = v_o) = v_today, 'no date: today';
end $$;
reset role;

-- ---------- 2. a salesman cannot choose the quotation date ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false);  -- Sachin
set role authenticated;
do $$
declare v_o uuid; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  begin
    perform public.save_quotation(null, '20000000-0000-0000-0000-0000000000e9', 15, null,
              '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]', p_order_date => v_today - 1);
    raise exception 'salesman chose the quotation date' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
  v_o := public.save_quotation(null, '20000000-0000-0000-0000-0000000000e9', 15, null,
           '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]', p_order_date => v_today);
  assert (select order_date from public.orders where id = v_o) = v_today, 'salesman: today is fine';
  insert into w3 values ('q_sales', v_o);
  begin
    perform public.confirm_order(v_o, false, false, v_today - 1);
    raise exception 'salesman dated his invoice' using errcode = 'ZZ999';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------- 3. the office dates the invoice ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
declare v_i uuid; v_i2 uuid; v_i3 uuid; v_o2 uuid; v_o3 uuid; v_today date := (now() at time zone 'Asia/Kolkata')::date;
        v_inv public.invoices%rowtype;
begin
  begin
    perform public.confirm_order((select v from w3 where k = 'q1'), false, true, v_today + 1);
    raise exception 'future invoice date accepted' using errcode = 'ZZ999';
  exception when sqlstate 'P0001' then null;
  end;

  v_i := public.confirm_order((select v from w3 where k = 'q1'), false, true, v_today - 5);
  select * into v_inv from public.invoices where id = v_i;
  assert v_inv.invoice_date = v_today - 5, 'invoice dated 5 days back';
  assert v_inv.due_date = v_today - 5 + v_inv.credit_days, 'due date follows';
  assert v_inv.fy = public.fy_label(v_today - 5), 'number year follows the date';
  assert exists (select 1 from public.audit_log where table_name = 'invoice_date' and record_id = v_i::text
                   and (new_data ->> 'at_billing')::boolean and (new_data ->> 'invoice_date')::date = v_today - 5), 'logged';

  -- a date in the previous financial year takes that year's number series
  v_o2 := public.save_quotation(null, '20000000-0000-0000-0000-0000000000e9', 15, null,
            '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]', p_order_date => v_today - 400);
  v_i2 := public.confirm_order(v_o2, false, true, v_today - 400);
  select * into v_inv from public.invoices where id = v_i2;
  assert v_inv.fy = public.fy_label(v_today - 400) and v_inv.invoice_no like '%/' || public.fy_label(v_today - 400) || '/%', 'earlier year: its series';

  -- no date: today, nothing logged
  v_o3 := public.save_quotation(null, '20000000-0000-0000-0000-0000000000e9', 15, null,
            '[{"product_id":"30000000-0000-0000-0000-000000000001","qty":1}]');
  v_i3 := public.confirm_order(v_o3, false, true);
  assert (select invoice_date from public.invoices where id = v_i3) = v_today, 'no date: today';
  assert not exists (select 1 from public.audit_log where table_name = 'invoice_date' and record_id = v_i3::text), 'today: not logged';
end $$;
reset role;

select set_config('request.jwt.claim.sub', '', false);
\echo 'ok  w3 document dates'
