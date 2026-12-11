-- =============================================================================
-- CA portal (0045, 0046)
--
--   1. the Super Admin adds a CA login
--   2. deny by default: as the CA, every table and view shows nothing but his
--      own profile / membership / business; the helpers say he is not an
--      active user; he can't write or take a retailer number
--   3. ca_gst_period: GST-brand invoices (issued and cancelled), credit notes,
--      HSN (sold less returned), purchases and returns; a non-GST brand and
--      opening balances are left out; shops with / without a GST number apart
--   4. ca_document_ok: GST documents yes, others no
--   5. other roles: warehouse / salesman can't use the CA functions; Super
--      Admin and Manager can (Billing too since 0050: tests/db/u8_gst_send_test.sql)
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);

-- BLUEI is a non-GST brand (the old fixture product carried 18%).
update public.products set gst_rate = 0 where brand_id = (select id from public.brands where name = 'BLUEI');

insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000ca', 'ca@apex.test', '{}', '{"full_name":"Chetan CA"}');

-- ---------- 1. the Super Admin adds the CA ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin
set role authenticated;
do $$
begin
  assert public.add_member('ca@apex.test', 'ca') = '00000000-0000-0000-0000-0000000000ca', 'CA added to Apex';
end $$;
reset role;

-- Fixtures: a registered and an unregistered shop, CONQRETE and BLUEI bills.
select set_config('request.jwt.claim.sub', '', false);
insert into public.retailers (shop_name, mobile, gstin, billing_address, billing_city, billing_pincode, billing_state_code)
values ('CA GST Shop', '9311100051', '27AAACA1234B1Z5', 'Station Road', 'Sangamner', '422605', '27'),
       ('CA Plain Shop', '9311100052', null, 'Main Road', 'Sangamner', '422605', '27');
insert into public.products (id, name, brand_id, sku, category_id, purchase_cost, purchase_cost_mode, retailer_price, mrp, gst_rate, hsn_code)
select '30000000-0000-0000-0000-0000000000ca', 'CA Charger', brand_id, 'CQ-CA-1', category_id, 70, 'exclusive', 100, 199, 18, '85044030'
  from public.products where id = '30000000-0000-0000-0000-000000000002';
insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, unit_cost)
select '30000000-0000-0000-0000-0000000000ca', id, 'stock_in', 50, 70 from public.warehouses where name = 'CONQRETE Warehouse';

create temp table cx (k text primary key, v uuid);
grant all on cx to authenticated;
insert into cx select 'gst_shop', id from public.retailers where mobile = '9311100051';
insert into cx select 'plain_shop', id from public.retailers where mobile = '9311100052';

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
declare v_a uuid; v_b uuid; v_c uuid; v_line uuid;
begin
  v_a := public.confirm_order(public.save_quotation(null, (select v from cx where k = 'gst_shop'), 15, null,
           '[{"product_id":"30000000-0000-0000-0000-0000000000ca","qty":4}]'::jsonb));
  v_b := public.confirm_order(public.save_quotation(null, (select v from cx where k = 'plain_shop'), 15, null,
           '[{"product_id":"30000000-0000-0000-0000-0000000000ca","qty":3}]'::jsonb));
  v_c := public.confirm_order(public.save_quotation(null, (select v from cx where k = 'plain_shop'), 15, null,
           '[{"product_id":"30000000-0000-0000-0000-0000000000ca","qty":1}]'::jsonb));
  perform public.cancel_invoice(v_c, 'billed twice');
  select id into v_line from public.invoice_lines where invoice_id = v_a;
  insert into cx values ('a', v_a), ('b', v_b), ('c', v_c),
    ('cn', public.create_credit_note(v_a, '1 came back', false, jsonb_build_array(jsonb_build_object('invoice_line_id', v_line, 'qty', 1))));
end $$;
reset role;

-- An invoice billed before its product had an HSN code: the line has none.
select set_config('apex.invoice_edit', 'on', false);
update public.invoice_lines set hsn_code = null where invoice_id = (select v from cx where k = 'b');
select set_config('apex.invoice_edit', 'off', false);

-- ---------- 2. deny by default ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000ca', false);
set role authenticated;
do $$
declare t record; n bigint; v_seen text[] := '{}';
begin
  assert not public.is_active_user(), 'a CA is not an active user of the modules';
  assert public.has_role('ca') and not public.has_role('super_admin', 'manager', 'billing', 'warehouse', 'salesman'), 'role is ca';
  assert public.my_brand_ids() = '{}'::uuid[], 'no brand access';
  for t in select c.relname from pg_class c
            where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p')
              and has_table_privilege('authenticated', c.oid, 'select')
            order by 1 loop
    execute format('select count(*) from public.%I', t.relname) into n;
    if n > 0 then v_seen := v_seen || (t.relname || ':' || n); end if;
  end loop;
  -- His own profile, his membership and his business, nothing else.
  assert v_seen <@ array['profiles:1', 'tenant_members:1', 'tenants:1', 'tenant_people:1'],
    format('a CA sees only himself and his business, saw %s', v_seen);
  assert (select count(*) from storage.objects) = 0, 'no stored files';
  begin
    perform public.next_retailer_code();
    raise exception 'a CA took a retailer number';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.expenses (employee_id, expense_date, amount, description) values (auth.uid(), current_date, 10, 'x');
    raise exception 'a CA wrote an expense';
  exception when insufficient_privilege or not_null_violation or check_violation or raise_exception then
    if sqlerrm = 'a CA wrote an expense' then raise; end if;
  end;
end $$;

reset role;

-- ---------- 3. the period's documents ----------
-- Called as the CA (his token), checked against the tables as the owner.
do $$
declare
  d jsonb := public.ca_gst_period(date_trunc('month', current_date)::date, (date_trunc('month', current_date) + interval '1 month - 1 day')::date);
  v_a uuid := (select v from cx where k = 'a');
  v_b uuid := (select v from cx where k = 'b');
  v_c uuid := (select v from cx where k = 'c');
  v_cn uuid := (select v from cx where k = 'cn');
  x jsonb; h jsonb;
begin
  assert d -> 'company' ->> 'state_code' is not null, 'company details';
  select e into x from jsonb_array_elements(d -> 'invoices') e where e ->> 'id' = v_a::text;
  assert x ->> 'gstin' = '27AAACA1234B1Z5' and x ->> 'status' = 'issued', 'registered shop invoice with its GST number';
  assert (x -> 'rates' -> 0 ->> 'rt')::numeric = 18 and (x -> 'rates' -> 0 ->> 'txval')::numeric = 400, 'rate-wise taxable value';
  select e into x from jsonb_array_elements(d -> 'invoices') e where e ->> 'id' = v_b::text;
  assert x ->> 'gstin' is null, 'unregistered shop invoice has no GST number';
  select e into x from jsonb_array_elements(d -> 'invoices') e where e ->> 'id' = v_c::text;
  assert x ->> 'status' = 'cancelled' and x ->> 'cancel_reason' = 'billed twice', 'cancelled invoice listed with its reason';
  select e into x from jsonb_array_elements(d -> 'credit_notes') e where e ->> 'id' = v_cn::text;
  assert x ->> 'gstin' = '27AAACA1234B1Z5' and (x ->> 'taxable')::numeric = 100, 'credit note against the registered shop';

  -- Exactly the GST brand's invoices, none of BLUEI's, no opening balances.
  assert (select count(*) from jsonb_array_elements(d -> 'invoices')) =
         (select count(*) from public.invoices i join public.brands b on b.id = i.brand_id
           where b.name = 'CONQRETE' and not i.is_opening
             and i.invoice_date between date_trunc('month', current_date) and date_trunc('month', current_date) + interval '1 month - 1 day'),
    'every CONQRETE invoice of the month';
  assert not exists (select 1 from jsonb_array_elements(d -> 'invoices') e
                       join public.invoices i on i.id = (e ->> 'id')::uuid
                       join public.brands b on b.id = i.brand_id where b.name <> 'CONQRETE'), 'no BLUEI invoice';

  -- HSN: 4 + 3 sold, 1 returned; registered and unregistered apart; cancelled left out.
  select e into h from jsonb_array_elements(d -> 'hsn') e where e ->> 'hsn' = '85044030' and (e ->> 'b2b')::boolean;
  assert (h ->> 'qty')::numeric = 3 and (h ->> 'txval')::numeric = 300 and h ->> 'uqc' is not null, 'B2B HSN: 4 sold less 1 returned';
  select e into h from jsonb_array_elements(d -> 'hsn') e where e ->> 'hsn' = '85044030' and not (e ->> 'b2b')::boolean;
  assert (h ->> 'qty')::numeric = 3 and (h ->> 'txval')::numeric = 300, 'B2C HSN: 3 sold, the cancelled bill left out, the line without HSN takes the product''s code';
  assert not exists (select 1 from jsonb_array_elements(d -> 'hsn') e where e ->> 'hsn' = '' and e ->> 'desc' = 'CA Charger'), 'no CA Charger row without HSN';

  assert jsonb_typeof(d -> 'purchases') = 'array' and jsonb_typeof(d -> 'purchase_returns') = 'array', 'purchase lists';
  assert not exists (select 1 from jsonb_array_elements(d -> 'purchases') e
                       join public.purchases p on p.id = (e ->> 'id')::uuid
                       join public.brands b on b.id = p.brand_id where b.name <> 'CONQRETE' or p.status <> 'received'),
    'only received CONQRETE purchase bills';

  begin
    perform public.ca_gst_period(current_date - 200, current_date);
    raise exception 'a period longer than three months';
  exception when sqlstate 'P0001' then
    if sqlerrm not like 'Choose a period%' then raise; end if;
  end;

  -- ---------- 4. PDFs ----------
  assert public.ca_document_ok('invoice', v_a) and public.ca_document_ok('invoice', v_c), 'CONQRETE invoices open';
  assert public.ca_document_ok('credit-note', v_cn), 'credit note opens';
  assert not public.ca_document_ok('invoice', (select i.id from public.invoices i join public.brands b on b.id = i.brand_id
                                                 where b.name = 'BLUEI' limit 1)) or not exists (
           select 1 from public.invoices i join public.brands b on b.id = i.brand_id where b.name = 'BLUEI'), 'BLUEI invoice does not open';
  assert not public.ca_document_ok('receipt', v_a), 'no other kinds of document';
  assert not public.ca_document_ok('invoice', gen_random_uuid()), 'unknown document';
end $$;

-- A received CONQRETE purchase opens, an open purchase order doesn't.
do $$
declare v_rec uuid; v_ord uuid;
begin
  select p.id into v_rec from public.purchases p join public.brands b on b.id = p.brand_id
   where b.name = 'CONQRETE' and p.status = 'received' limit 1;
  select p.id into v_ord from public.purchases p where p.status = 'ordered' limit 1;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000ca', true);
  if v_rec is not null then
    assert (select public.ca_document_ok('purchase-order', v_rec)), 'received GST purchase bill opens';
  end if;
  if v_ord is not null then
    assert not (select public.ca_document_ok('purchase-order', v_ord)), 'a purchase order (not a bill) does not open';
  end if;
end $$;

-- ---------- 5. other roles ----------
do $$
declare u text;
begin
  foreach u in array array['00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000005'] loop
    perform set_config('request.jwt.claim.sub', u, true);
    begin
      perform public.ca_gst_period(current_date, current_date);
      raise exception 'role of % used the CA function', u;
    exception when insufficient_privilege then null;
    end;
    assert not public.ca_document_ok('invoice', (select v from cx where k = 'a')), 'others get no CA PDFs';
  end loop;
  foreach u in array array['00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002'] loop
    perform set_config('request.jwt.claim.sub', u, true);
    assert jsonb_array_length(public.ca_gst_period(current_date, current_date) -> 'invoices') >= 0, 'admin / manager see the CA view';
    assert public.is_active_user(), 'staff stay active users';
  end loop;
end $$;
select set_config('request.jwt.claim.sub', '', false);

\echo 'u5 CA portal: all passed'
