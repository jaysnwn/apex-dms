-- =============================================================================
-- Personal customers (0048)
--
--   1. every customer starts as a shop; staff can mark one personal
--   2. a personal customer on a route gets no planned visit
--   3. marked a shop again, it is planned
-- Uses the routes and schedules left by m9_routes_test.sql (Shop 12 is on the
-- route every Thursday).
-- =============================================================================
\set ON_ERROR_STOP 1
select set_config('request.jwt.claim.sub', '', false);

do $$
begin
  assert not exists (select 1 from public.retailers where is_personal), 'everyone starts as a shop';
end $$;

create temp table pc (k text primary key, v uuid, d date);
grant all on pc to authenticated;
-- Shop 12 is on m9's route every Thursday; take the first Thursday with nothing planned yet
insert into pc (k, v, d)
select 'shop12', r.id,
       (select min(g)::date from generate_series(current_date + 1, current_date + 31, interval '1 day') g
         where extract(isodow from g) = 4
           and not exists (select 1 from public.visits v where v.retailer_id = r.id and v.planned_date = g::date))
  from public.retailers r where r.shop_name = 'Shop 12';
do $$ begin
  assert (select d from pc where k = 'shop12') is not null, 'a free Thursday for Shop 12';
  assert exists (select 1 from public.route_outlets where retailer_id = (select v from pc where k = 'shop12') and is_active), 'Shop 12 is on a route';
end $$;

-- ---------- 1. the office marks Shop 12 personal ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);  -- billing
set role authenticated;
update public.retailers set is_personal = true where id = (select v from pc where k = 'shop12');
reset role;
do $$
begin
  assert (select is_personal from public.retailers where id = (select v from pc where k = 'shop12')), 'billing can mark a customer personal';
end $$;

-- ---------- 2. no visit for a personal customer ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);  -- manager
set role authenticated;
do $$
declare d date := (select d from pc where k = 'shop12');
begin
  perform public.generate_route_visits(d);
  assert not exists (select 1 from public.visits where planned_date = d and retailer_id = (select v from pc where k = 'shop12')),
    'personal customer gets no visit';
end $$;
reset role;

-- ---------- 3. a shop again: the visit is planned ----------
update public.retailers set is_personal = false where id = (select v from pc where k = 'shop12');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
set role authenticated;
do $$
declare d date := (select d from pc where k = 'shop12');
begin
  perform public.generate_route_visits(d);
  assert exists (select 1 from public.visits where planned_date = d and retailer_id = (select v from pc where k = 'shop12')),
    'as a shop it is planned again';
end $$;
reset role;

\echo 'u7 personal customers: all passed'
