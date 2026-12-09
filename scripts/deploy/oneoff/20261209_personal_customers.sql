-- =============================================================================
-- One-off, 9-Dec-2026: mark personal customers (migration 0048).
--
-- A customer whose name has none of the shop words below is a person billed in
-- their own name (Jay Sonawane, Pravin Abhang, ...), so it moves to the
-- Personal tab and off salesman routes. Shops without "mobile" in the name
-- (Bhole Electronics, OM ENTERPRISE) stay shops because of the other words.
-- Anything sorted wrongly is fixed on the customer's Edit page.
--
-- Run ONCE per database, after migration 0048 and a backup taken the same hour
-- (production), as ONE transaction. Check the list first:
--
--   select t.display_name, r.code, r.shop_name from public.retailers r
--     join public.tenants t on t.id = r.tenant_id
--    where not r.is_personal
--      and r.shop_name !~* 'mob|shop|electr|elctr|enterpri|galler|gallar|point|store|trader|trading|telecom|communicat|cent(er|re)|agenc|mart|world|zone|digital|accessor|solution|company'
--    order by 1, 3;
--
-- It refuses to commit unless the number it marks equals v_expected (set it
-- from that list) and nothing but is_personal changed.
-- =============================================================================
begin;
do $$
declare
  -- words that make a name a shop (matched anywhere, any case, common misspellings included)
  v_words constant text := 'mob|shop|electr|elctr|enterpri|galler|gallar|point|store|trader|trading|telecom|communicat|cent(er|re)|agenc|mart|world|zone|digital|accessor|solution|company';
  v_expected constant integer := -1;   -- set from the list above before running
  v_n integer;
  v_before text;
  v_after text;
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'retailers' and column_name = 'is_personal') then
    raise exception 'Migration 0048 is not applied';
  end if;
  select md5(string_agg(concat_ws('|', id, code, shop_name, mobile, gstin, route_id, salesman_id, credit_days, credit_limit, status), ',' order by id))
    into v_before from public.retailers;

  update public.retailers set is_personal = true
   where not is_personal and shop_name !~* v_words;
  get diagnostics v_n = row_count;

  select md5(string_agg(concat_ws('|', id, code, shop_name, mobile, gstin, route_id, salesman_id, credit_days, credit_limit, status), ',' order by id))
    into v_after from public.retailers;
  if v_before <> v_after then raise exception 'Something other than the customer type changed'; end if;
  if v_n <> v_expected then
    raise exception 'Would mark % customers personal, expected %. Check the list and set v_expected.', v_n, v_expected;
  end if;
  raise notice 'Marked % customers personal', v_n;
end $$;
commit;
