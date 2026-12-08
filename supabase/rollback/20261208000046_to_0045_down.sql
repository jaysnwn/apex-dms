-- =============================================================================
-- ROLLBACK of 0046 back to 0045. Run as ONE transaction, then 0045's rollback.
--
-- Refuses while a CA login is still a member of the business: remove that user
-- first (Users → Remove), so no one is left with a role the app no longer knows.
-- The CA functions go; is_active_user() and next_retailer_code() go back to
-- their 0022 / 0006 text, and tenant_people to its 0022 text.
-- =============================================================================
do $$
begin
  if exists (select 1 from public.tenant_members where role::text = 'ca') then
    raise exception 'A CA user is still a member: remove that user before rolling back';
  end if;
end $$;

drop function if exists public.ca_document_ok(text, uuid);
drop function if exists public.ca_gst_period(date, date);
drop function if exists public.gst_brand_ids();

create or replace view public.tenant_people as
select p.id, p.full_name, p.email, p.phone, m.role, m.is_active, m.can_reimburse, p.share_location,
       p.created_at, m.tenant_id
  from public.profiles p
  join public.tenant_members m on m.user_id = p.id and m.tenant_id = public.current_tenant_id();

create or replace function public.is_active_user()
returns boolean
language sql stable security definer set search_path = public as $$
  select public.current_app_role() is not null
$$;

create or replace function public.next_retailer_code()
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := public.current_tenant_id();
  v_value  integer;
  v_prefix text;
begin
  if v_tenant is null then
    raise exception 'No organization selected' using errcode = '42501';
  end if;
  insert into public.number_series (tenant_id, doc_type, fy) values (v_tenant, 'RETAILER', 'ALL')
  on conflict (tenant_id, doc_type, fy) do nothing;
  update public.number_series set next_value = next_value + 1
   where tenant_id = v_tenant and doc_type = 'RETAILER' and fy = 'ALL'
  returning next_value - 1 into v_value;
  select doc_prefix into v_prefix from public.company_settings where tenant_id = v_tenant;
  return coalesce(v_prefix, 'DOC') || '-R-' || lpad(v_value::text, 4, '0');
end $$;
