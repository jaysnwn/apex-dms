-- =============================================================================
-- 0054 tests: per-business payment methods and customer word.
--   1. Apex keeps its settings unset (cash + UPI, "Retailers").
--   2. Only real methods, at least one, and only retailer / distributor.
--   3. A Super Admin saves them for their own business; a Manager cannot.
-- Runs as the server in the APEX TRADING CO. tenant (app.tenant_id).
-- =============================================================================
\set ON_ERROR_STOP 1

do $$
begin
  assert (select payment_methods is null and customer_term is null from public.company_settings
           where tenant_id = 'a9e70000-0000-4000-8000-000000000001'), 'Apex settings stay unset';
end $$;

do $$
begin
  begin
    update public.company_settings set payment_methods = '{}';
    raise exception 'empty list accepted';
  exception when check_violation then null;
  end;
  begin
    update public.company_settings set customer_term = 'dealer';
    raise exception 'unknown customer word accepted';
  exception when check_violation then null;
  end;
  begin
    update public.company_settings set payment_methods = array['cash', null]::public.payment_method[];
    raise exception 'null method accepted';
  exception when check_violation then null;
  end;
end $$;

-- Super Admin of Apex saves, then puts Apex back as it was
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
update public.company_settings set payment_methods = '{cash,upi,bank_transfer,cheque}', customer_term = 'distributor';
do $$
begin
  assert (select payment_methods = '{cash,upi,bank_transfer,cheque}' and customer_term = 'distributor' from public.company_settings),
    'Super Admin saves the settings';
end $$;
update public.company_settings set payment_methods = null, customer_term = null;
reset role;

-- A Manager cannot change them (row-level security: no row is updated)
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
update public.company_settings set customer_term = 'distributor';
reset role;
do $$
begin
  assert (select customer_term is null from public.company_settings
           where tenant_id = 'a9e70000-0000-4000-8000-000000000001'), 'Manager cannot change the settings';
end $$;

\echo 'w4 business settings: all passed'
