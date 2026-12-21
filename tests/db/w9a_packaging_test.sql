-- =============================================================================
-- 0059 tests: packaging development
--   1. switched off: nothing works
--   2. one project per finished product; only finished products
--   3. pieces: a packaging product is made (SKU <product>-BOX, -BOX-2…); an
--      existing packaging product can be used once
--   4. design versions: files first; the sender cannot approve; changes need a
--      note; files lock once sent; one approved at a time (older superseded)
--   5. samples and quotes; choosing one quote unchooses the other
--   6. purchase orders: a piece with no approved design cannot be ordered; a
--      line carries the approved design; a superseded one is refused
--   7. who sees what: warehouse sees designs, not quotes; billing sees nothing
--   8. a done project is closed for work until reopened
-- Runs in the APEX TRADING CO. test tenant with users of m0
-- (Super Admin 01, Manager 02, Billing 03, Warehouse 04).
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claims', '', false);

create temp table w8 (k text primary key, v uuid);
-- 0075: packaging is for Super Admins only, so a second Super Admin ("Sanjay")
-- does the work the manager used to do here.
insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-0000000000a2', 'admin2@apex.test', '{"role":"super_admin","tenant_id":"a9e70000-0000-4000-8000-000000000001"}', '{"full_name":"Sanjay Second Admin"}')
on conflict (id) do nothing;
grant all on w8 to authenticated;

insert into public.suppliers (id, name, country, currency, supplier_kind, credit_days)
values ('70000000-0000-0000-0000-000000005901', 'Sangam Print Pack', 'India', 'INR', 'packaging', 30),
       ('70000000-0000-0000-0000-000000005902', 'Shenzhen Box Co.', 'China', 'CNY', 'packaging', 0);
insert into public.warehouses (id, name, brand_id, purpose, site)
select '60000000-0000-0000-0000-000000005901', 'Pune Packing', id, 'production', 'Pune' from public.brands where name = 'CONQRETE' and tenant_id = 'a9e70000-0000-4000-8000-000000000001';
insert into public.products (id, name, brand_id, sku, purchase_cost, purchase_cost_mode, retailer_price, mrp, gst_rate, item_type)
select v.id::uuid, v.name, b.id, v.sku, 0, 'exclusive', v.price, v.price, 18, v.item_type
  from public.brands b,
       (values ('30000000-0000-0000-0000-000000005901', '65W GaN charger', 'CQ-GAN65', 1499, null),
               ('30000000-0000-0000-0000-000000005902', '65W charger unit (bare)', 'CQ-GAN65-U', 0, 'component'),
               ('30000000-0000-0000-0000-000000005903', 'Generic warranty card', 'CQ-WCARD-T', 0, 'packaging'))
         as v(id, name, sku, price, item_type)
 where b.name = 'CONQRETE' and b.tenant_id = 'a9e70000-0000-4000-8000-000000000001';

-- ---------- 1. Switched off ----------
update public.company_settings set supply_chain = null;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$
begin
  perform public.save_packaging_project(null, '30000000-0000-0000-0000-000000005901', '65W charger', null, null, null);
  raise exception 'worked while off';
exception when insufficient_privilege then null;
end $$;
reset role;
update public.company_settings set supply_chain = true;

-- ---------- 2–3. Project and pieces ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);  -- second super admin
set role authenticated;
do $$
declare v_p uuid; v_box uuid; v_box2 uuid; v_card uuid; r record;
begin
  begin
    perform public.save_packaging_project(null, '30000000-0000-0000-0000-000000005902', 'bare unit', null, null, null);
    raise exception 'project on a component';
  exception when others then assert sqlerrm like '%finished product%', sqlerrm;
  end;
  v_p := public.save_packaging_project(null, '30000000-0000-0000-0000-000000005901', '65W charger packaging',
                                       'Premium matte black box, Diwali launch', current_date + 30, null);
  assert (select project_no like '%/PKG/%' from public.packaging_projects where id = v_p), 'PKG number';
  begin
    perform public.save_packaging_project(null, '30000000-0000-0000-0000-000000005901', 'again', null, null, null);
    raise exception 'second project for the product';
  exception when others then assert sqlerrm like '%already has a packaging project%', sqlerrm;
  end;

  v_box := public.save_packaging_item(null, v_p, 'box', 'Retail box', 1, null,
             '{"length_mm":"120","width_mm":"70","height_mm":"40","material":"Duplex board","gsm":"350","printing":"4+0 CMYK","finish":"Matte lam + spot UV"}');
  select * into r from public.products where id = (select product_id from public.packaging_items where id = v_box);
  assert r.sku = 'CQ-GAN65-BOX' and r.item_type = 'packaging' and r.brand_id = (select brand_id from public.products where id = '30000000-0000-0000-0000-000000005901'),
    format('packaging product made: %s %s', r.sku, r.item_type);
  assert (select gsm = 350 and length_mm = 120 and finish = 'Matte lam + spot UV' from public.packaging_items where id = v_box), 'specs saved';
  v_box2 := public.save_packaging_item(null, v_p, 'box', 'Gift sleeve box', 1, null, '{}');
  assert (select sku from public.products where id = (select product_id from public.packaging_items where id = v_box2)) = 'CQ-GAN65-BOX-2', 'second SKU';
  v_card := public.save_packaging_item(null, v_p, 'card', 'Warranty card', 1, '30000000-0000-0000-0000-000000005903', '{}');
  begin
    perform public.save_packaging_item(null, v_p, 'card', 'Card again', 1, '30000000-0000-0000-0000-000000005903', '{}');
    raise exception 'product used twice';
  exception when others then assert sqlerrm like '%already a piece%', sqlerrm;
  end;
  begin
    perform public.save_packaging_item(null, v_p, 'insert', 'Tray', 1, '30000000-0000-0000-0000-000000005902', '{}');
    raise exception 'component as packaging';
  exception when others then assert sqlerrm like '%type packaging%', sqlerrm;
  end;
  -- finished goods only are sold: the new packaging product cannot go on a quotation
  assert (select item_type from public.products where sku = 'CQ-GAN65-BOX') = 'packaging', 'not for sale';
  insert into w8 values ('project', v_p), ('box', v_box), ('box2', v_box2), ('card', v_card);
end $$;
reset role;

-- ---------- 4. Design versions ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);  -- second super admin
set role authenticated;
do $$
declare v_box uuid := (select v from w8 where k = 'box'); v1 uuid; v_f uuid; v_t text := public.current_tenant_id()::text;
begin
  v1 := public.new_packaging_version(v_box, 'First design from the agency');
  begin
    perform public.new_packaging_version(v_box, 'two at once');
    raise exception 'two open versions';
  exception when others then assert sqlerrm like '%still in progress%', sqlerrm;
  end;
  begin
    perform public.move_packaging_version(v1, 'submit');
    raise exception 'sent without files';
  exception when others then assert sqlerrm like '%Upload the design file%', sqlerrm;
  end;
  begin
    perform public.add_packaging_file(v_box, v1, null, 'artwork', 'other-business/' || v_box || '/a.pdf', 'a.pdf', 'application/pdf', 100);
    raise exception 'path outside the business';
  exception when others then assert sqlerrm like '%Bad file%', sqlerrm;
  end;
  begin
    perform public.add_packaging_file(v_box, v1, null, 'artwork', v_t || '/' || v_box || '/../x.pdf', 'x.pdf', 'application/pdf', 100);
    raise exception 'dotdot path';
  exception when others then assert sqlerrm like '%Bad file%', sqlerrm;
  end;
  v_f := public.add_packaging_file(v_box, v1, null, 'dieline', v_t || '/' || v_box || '/d1.pdf', 'Dieline v1.pdf', 'application/pdf', 2048);
  assert public.remove_packaging_file(v_f) = v_t || '/' || v_box || '/d1.pdf', 'remove returns the path';
  perform public.add_packaging_file(v_box, v1, null, 'artwork', v_t || '/' || v_box || '/a1.pdf', 'Box artwork v1.pdf', 'application/pdf', 4096);
  perform public.move_packaging_version(v1, 'submit');
  begin
    perform public.add_packaging_file(v_box, v1, null, 'mockup', v_t || '/' || v_box || '/m1.png', 'm.png', 'image/png', 10);
    raise exception 'file added in review';
  exception when others then assert sqlerrm like '%only be added to a draft%', sqlerrm;
  end;
  insert into w8 values ('v1', v1);
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin
set role authenticated;
do $$
declare v1 uuid := (select v from w8 where k = 'v1');
begin
  begin
    perform public.move_packaging_version(v1, 'changes');
    raise exception 'changes without a note';
  exception when others then assert sqlerrm like '%what has to change%', sqlerrm;
  end;
  perform public.move_packaging_version(v1, 'changes', 'Logo too small; MRP block missing');
  assert (select status = 'changes_requested' and decision_note like 'Logo%' from public.packaging_versions where id = v1), 'changes asked';
  assert (select stage from public.packaging_item_status where item_id = (select v from w8 where k = 'box')) = 'changes', 'stage changes';
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);  -- second super admin
set role authenticated;
do $$
declare v_box uuid := (select v from w8 where k = 'box'); v2 uuid; v_t text := public.current_tenant_id()::text;
begin
  v2 := public.new_packaging_version(v_box, 'Bigger logo, MRP block added');
  assert (select version_no from public.packaging_versions where id = v2) = 2, 'v2';
  perform public.add_packaging_file(v_box, v2, null, 'artwork', v_t || '/' || v_box || '/a2.pdf', 'Box artwork v2.pdf', 'application/pdf', 4096);
  perform public.move_packaging_version(v2, 'submit');
  assert (select stage from public.packaging_item_status where item_id = v_box) = 'in_review', 'stage in review';
  insert into w8 values ('v2', v2);
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin
set role authenticated;
do $$
declare v_box uuid := (select v from w8 where k = 'box'); v2 uuid := (select v from w8 where k = 'v2');
begin
  perform public.move_packaging_version(v2, 'approve', 'Good to print');
  assert (select status from public.packaging_versions where id = v2) = 'approved', 'v2 approved';
  assert (select approved_version_no = 2 and stage = 'approved' from public.packaging_item_status where item_id = v_box), 'stage approved';
end $$;
reset role;

-- ---------- 5. Samples and quotes ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);  -- second super admin
set role authenticated;
do $$
declare v_box uuid := (select v from w8 where k = 'box'); v2 uuid := (select v from w8 where k = 'v2');
        s uuid; q1 uuid; q2 uuid; v_t text := public.current_tenant_id()::text;
begin
  begin
    perform public.save_packaging_sample(null, v_box, (select v from w8 where k = 'v1'), 'physical_sample', null, current_date, null);
    raise exception 'sample of a rejected version';
  exception when others then assert sqlerrm like '%in review or approved%', sqlerrm;
  end;
  s := public.save_packaging_sample(null, v_box, v2, 'physical_sample', '70000000-0000-0000-0000-000000005901', current_date, 'Pre-production sample');
  perform public.add_packaging_file(v_box, null, s, 'photo', v_t || '/' || v_box || '/s1.jpg', 'sample.jpg', 'image/jpeg', 900);
  begin
    perform public.decide_packaging_sample(s, 'rejected');
    raise exception 'rejected without a note';
  exception when others then assert sqlerrm like '%what is wrong%', sqlerrm;
  end;
  perform public.decide_packaging_sample(s, 'approved', 'Colours match');
  assert (select stage = 'ready' and sample_status = 'approved' from public.packaging_item_status where item_id = v_box), 'stage ready';
  begin
    perform public.add_packaging_file(v_box, null, s, 'photo', v_t || '/' || v_box || '/s2.jpg', 'sample2.jpg', 'image/jpeg', 900);
    raise exception 'photo after decision';
  exception when others then assert sqlerrm like '%being checked%', sqlerrm;
  end;

  q1 := public.save_packaging_quote(null, v_box, '70000000-0000-0000-0000-000000005901', current_date, 'INR', 5000, 6.40, 3000, 12, current_date + 30, 'incl. spot UV');
  q2 := public.save_packaging_quote(null, v_box, '70000000-0000-0000-0000-000000005902', current_date, 'CNY', 5000, 0.42, 5000, 20, null, null);
  perform public.choose_packaging_quote(q1, true);
  perform public.choose_packaging_quote(q2, true);
  assert (select count(*) from public.packaging_quotes where item_id = v_box and is_chosen) = 1, 'one chosen';
  assert (select is_chosen from public.packaging_quotes where id = q2), 'q2 chosen';
  perform public.choose_packaging_quote(q1, true);
  begin
    perform public.save_packaging_quote(null, v_box, '70000000-0000-0000-0000-000000005901', current_date, 'INR', 0, 6, null, null, null, null);
    raise exception 'zero qty quote';
  exception when others then assert sqlerrm like '%quantity%', sqlerrm;
  end;
  perform public.delete_packaging_quote(q2);
  perform public.packaging_comment(null, v_box, v2, 'Printer confirms Pantone 426C');
  insert into w8 values ('sample', s), ('q1', q1);
end $$;
reset role;

-- ---------- 6. Purchase orders ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);  -- second super admin
set role authenticated;
do $$
declare v_box uuid := (select v from w8 where k = 'box'); v_box2 uuid := (select v from w8 where k = 'box2');
        v_prod uuid; v_prod2 uuid; v_o uuid;
begin
  select product_id into v_prod from public.packaging_items where id = v_box;
  select product_id into v_prod2 from public.packaging_items where id = v_box2;
  begin
    perform public.save_supply_order(null, '70000000-0000-0000-0000-000000005901', 'INR', null, null, null,
          '60000000-0000-0000-0000-000000005901', current_date, null, null, null, null, null, null,
          jsonb_build_array(jsonb_build_object('product_id', v_prod2, 'qty', 5000, 'unit_price', 7)));
    raise exception 'ordered a piece with no approved design';
  exception when others then assert sqlerrm like '%no approved design yet%', sqlerrm;
  end;
  v_o := public.save_supply_order(null, '70000000-0000-0000-0000-000000005901', 'INR', null, null, null,
          '60000000-0000-0000-0000-000000005901', current_date, null, null, null, null, null, null,
          jsonb_build_array(jsonb_build_object('product_id', v_prod, 'qty', 5000, 'unit_price', 6.4),
                            jsonb_build_object('product_id', '30000000-0000-0000-0000-000000005902', 'qty', 10, 'unit_price', 0.5)));
  assert (select packaging_version_id from public.supply_order_lines where order_id = v_o and product_id = v_prod) = (select v from w8 where k = 'v2'),
    'line carries the approved design';
  assert (select packaging_version_id is null from public.supply_order_lines where order_id = v_o
            and product_id = '30000000-0000-0000-0000-000000005902'), 'a product that is no piece carries no design';
  begin
    perform public.save_supply_order(null, '70000000-0000-0000-0000-000000005901', 'INR', null, null, null,
          '60000000-0000-0000-0000-000000005901', current_date, null, null, null, null, null, null,
          '[{"product_id":"30000000-0000-0000-0000-000000005903","qty":5000,"unit_price":0.8}]');
    raise exception 'ordered the warranty card with no design';
  exception when others then assert sqlerrm like '%Warranty card has no approved design%', sqlerrm;
  end;
  perform public.move_supply_order(v_o, 'submit');
  insert into w8 values ('po', v_o);
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin
set role authenticated;
do $$
declare v_box uuid := (select v from w8 where k = 'box'); v_prod uuid;
begin
  perform public.move_supply_order((select v from w8 where k = 'po'), 'approve');
  assert (select stage = 'ordered' and ordered_qty = 5000 from public.packaging_item_status where item_id = v_box), 'stage ordered';
  select product_id into v_prod from public.packaging_items where id = v_box;
  -- a superseded or rejected design cannot be put on a line directly
  begin
    update public.supply_order_lines set packaging_version_id = (select v from w8 where k = 'v1')
     where order_id = (select v from w8 where k = 'po') and product_id = v_prod;
    raise exception 'line changed directly';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
-- as the database owner (no signed-in user): the trigger itself refuses an unapproved design
do $$
declare v_prod uuid := (select product_id from public.packaging_items where id = (select v from w8 where k = 'box'));
begin
  update public.supply_order_lines set packaging_version_id = (select v from w8 where k = 'v1')
   where order_id = (select v from w8 where k = 'po') and product_id = v_prod;
  raise exception 'trigger let a rejected design through';
exception when others then assert sqlerrm like '%only the approved design%', sqlerrm;
end $$;

-- ---------- 7. Who sees what (0075: Super Admins only) ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false);  -- warehouse
set role authenticated;
do $$
begin
  assert (select count(*) from public.packaging_versions) = 0 and (select count(*) from public.packaging_files) = 0
     and (select count(*) from public.packaging_quotes) = 0 and (select count(*) from public.packaging_item_status) = 0,
    'warehouse sees no packaging';
  begin
    perform public.new_packaging_version((select v from w8 where k = 'box2'), 'warehouse design');
    raise exception 'warehouse made a version';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
insert into w8 select 'box_product', product_id from public.packaging_items where id = (select v from w8 where k = 'box');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
begin
  assert (select count(*) from public.packaging_projects) = 0 and (select count(*) from public.packaging_versions) = 0
     and (select count(*) from public.packaging_quotes) = 0, 'manager sees no packaging';
  begin
    perform public.new_packaging_version((select v from w8 where k = 'box2'), 'manager design');
    raise exception 'manager made a version';
  exception when insufficient_privilege then assert sqlerrm like 'Only a Super Admin%', sqlerrm;
  end;
  -- a manager cannot order packaging, even a piece with an approved design
  begin
    perform public.save_supply_order(null, '70000000-0000-0000-0000-000000005901', 'INR', null, null, null,
          '60000000-0000-0000-0000-000000005901', current_date, null, null, null, null, null, null,
          jsonb_build_array(jsonb_build_object('product_id', (select v from w8 where k = 'box_product'), 'qty', 10, 'unit_price', 6.4)));
    raise exception 'manager ordered packaging';
  exception when insufficient_privilege then assert sqlerrm like 'Only a Super Admin can order packaging%', sqlerrm;
  end;
end $$;
reset role;
-- printer orders are told apart from import orders
do $$
begin
  assert exists (select 1 from public.supply_order_kind where order_id = (select v from w8 where k = 'po') and not packaging),
    'an order with a part on it is not a printer order';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
do $$
begin
  assert (select count(*) from public.packaging_projects) = 0 and (select count(*) from public.packaging_versions) = 0
     and (select count(*) from public.packaging_files) = 0, 'billing sees no packaging';
end $$;
reset role;

-- ---------- 8. Done project is closed; approving a new version supersedes ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);  -- second super admin
set role authenticated;
do $$
declare v_p uuid := (select v from w8 where k = 'project'); v_box uuid := (select v from w8 where k = 'box'); v3 uuid;
        v_t text := public.current_tenant_id()::text;
begin
  perform public.set_packaging_project_status(v_p, 'done', 'Launched');
  begin
    perform public.new_packaging_version(v_box, 'after done');
    raise exception 'worked on a done project';
  exception when others then assert sqlerrm like '%Reopen it first%', sqlerrm;
  end;
  begin
    perform public.set_packaging_project_status(v_p, 'cancelled');
    raise exception 'cancelled without reason';
  exception when others then assert sqlerrm like '%Say why%', sqlerrm;
  end;
  perform public.set_packaging_project_status(v_p, 'active', 'Reprint with new address');
  v3 := public.new_packaging_version(v_box, 'New address');
  perform public.add_packaging_file(v_box, v3, null, 'artwork', v_t || '/' || v_box || '/a3.pdf', 'Box artwork v3.pdf', 'application/pdf', 4096);
  perform public.move_packaging_version(v3, 'submit');
  insert into w8 values ('v3', v3);
  begin
    perform public.set_packaging_item_status((select v from w8 where k = 'box2'), 'dropped');
    raise exception 'dropped without reason';
  exception when others then assert sqlerrm like '%Say why%', sqlerrm;
  end;
  perform public.set_packaging_item_status((select v from w8 where k = 'box2'), 'dropped', 'One box is enough');
  assert (select stage from public.packaging_item_status where item_id = (select v from w8 where k = 'box2')) = 'dropped', 'dropped';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);  -- super admin
set role authenticated;
do $$
declare v_box uuid := (select v from w8 where k = 'box');
begin
  perform public.move_packaging_version((select v from w8 where k = 'v3'), 'approve');
  assert (select status from public.packaging_versions where id = (select v from w8 where k = 'v2')) = 'superseded', 'v2 superseded';
  assert (select count(*) from public.packaging_versions where item_id = v_box and status = 'approved') = 1, 'one approved';
  -- the order printed from v2 keeps v2
  assert (select packaging_version_id from public.supply_order_lines where order_id = (select v from w8 where k = 'po')
            and packaging_version_id is not null) = (select v from w8 where k = 'v2'), 'PO keeps its design';
  assert (select stage = 'approved' and approved_version_no = 3 from public.packaging_item_status where item_id = v_box),
    'new design not ordered or sampled yet';
  assert (select count(*) from public.packaging_events where project_id = (select v from w8 where k = 'project')) >= 15, 'history kept';
end $$;
reset role;

update public.company_settings set supply_chain = null;
\echo 'w8 packaging development: all passed'
