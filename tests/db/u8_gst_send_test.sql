-- =============================================================================
-- GST filing for Billing; shop ids for sending each shop its month (0050)
--
--   1. Billing gets the month's sales documents, each with its shop's id, and
--      no purchase bills or returns to suppliers
--   2. the CA and the Manager still get the purchases
--   3. ca_document_ok: Billing opens invoices and credit notes, not purchase bills
--   4. Warehouse and Salesman still get nothing
-- Runs after u5 (its CA user and November-style data are already there).
-- =============================================================================
\set ON_ERROR_STOP 1

do $$
declare
  v_from date := date_trunc('month', current_date)::date;
  v_to   date := (date_trunc('month', current_date) + interval '1 month - 1 day')::date;
  d jsonb; v_purch int; v_inv uuid; v_cn uuid; v_pur uuid;
begin
  -- The month as the Manager sees it, to compare with.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
  d := public.ca_gst_period(v_from, v_to);
  v_purch := jsonb_array_length(d -> 'purchases');
  assert jsonb_array_length(d -> 'invoices') > 0, 'the month has GST invoices';
  assert not exists (select 1 from jsonb_array_elements(d -> 'invoices') e
                      where (e ->> 'retailer_id')::uuid is distinct from (select retailer_id from public.invoices where id = (e ->> 'id')::uuid)),
    'every invoice carries its own shop''s id';
  assert not exists (select 1 from jsonb_array_elements(d -> 'credit_notes') e
                      where (e ->> 'retailer_id')::uuid is distinct from (select retailer_id from public.credit_notes where id = (e ->> 'id')::uuid)),
    'every credit note carries its own shop''s id';
  select (e ->> 'id')::uuid into v_inv from jsonb_array_elements(d -> 'invoices') e limit 1;
  select (e ->> 'id')::uuid into v_cn from jsonb_array_elements(d -> 'credit_notes') e limit 1;
  select p.id into v_pur from public.purchases p
   where p.brand_id = any (public.gst_brand_ids()) and p.status = 'received' limit 1;

  -- 2. the CA sees the same, purchases included
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000ca', true);
  assert jsonb_array_length(public.ca_gst_period(v_from, v_to) -> 'purchases') = v_purch, 'CA still gets the purchase bills';
  if v_pur is not null then
    assert public.ca_document_ok('purchase-order', v_pur), 'CA still opens a GST purchase bill';
  end if;

  -- 1. Billing: sales documents, no purchases
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', true);
  d := public.ca_gst_period(v_from, v_to);
  assert jsonb_array_length(d -> 'invoices') > 0, 'Billing gets the invoices';
  assert jsonb_array_length(d -> 'purchases') = 0 and jsonb_array_length(d -> 'purchase_returns') = 0, 'Billing gets no purchase bills or returns';
  -- 3.
  assert public.ca_document_ok('invoice', v_inv), 'Billing opens a GST invoice';
  if v_cn is not null then
    assert public.ca_document_ok('credit-note', v_cn), 'Billing opens a GST credit note';
  end if;
  if v_pur is not null then
    assert not public.ca_document_ok('purchase-order', v_pur), 'Billing does not open purchase bills here';
  end if;

  -- 4. Warehouse and Salesman: nothing
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', true);
  begin
    perform public.ca_gst_period(v_from, v_to);
    raise exception 'warehouse used GST filing';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', true);
  begin
    perform public.ca_gst_period(v_from, v_to);
    raise exception 'salesman used GST filing';
  exception when insufficient_privilege then null;
  end;
  assert not public.ca_document_ok('invoice', v_inv), 'salesman gets no GST filing PDF';
end $$;
select set_config('request.jwt.claim.sub', '', false);

\echo 'u8 GST filing for Billing: all passed'
