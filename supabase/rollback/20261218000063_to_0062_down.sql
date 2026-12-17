-- Rollback of 0063 (packaging development): back to 0062.
-- Refused while any packaging project exists (a project may have made
-- packaging products, and its files live on Cloudinary).
do $$
begin
  if exists (select 1 from public.packaging_projects) then
    raise exception 'Rollback refused: packaging projects exist';
  end if;
end $$;

drop trigger supply_order_lines_packaging on public.supply_order_lines;
drop function public.supply_order_line_packaging();
drop function public.packaging_comment(uuid, uuid, uuid, text);
drop function public.decide_packaging_sample(uuid, text, text);
drop function public.save_packaging_sample(uuid, uuid, uuid, text, uuid, date, text);
drop function public.delete_packaging_quote(uuid);
drop function public.choose_packaging_quote(uuid, boolean);
drop function public.save_packaging_quote(uuid, uuid, uuid, date, text, numeric, numeric, numeric, integer, date, text);
drop function public.remove_packaging_file(uuid);
drop function public.add_packaging_file(uuid, uuid, uuid, text, text, text, text, bigint);
drop function public.move_packaging_version(uuid, text, text);
drop function public.new_packaging_version(uuid, text);
drop function public.set_packaging_item_status(uuid, text, text);
drop function public.save_packaging_item(uuid, uuid, text, text, numeric, uuid, jsonb);
drop function public.set_packaging_project_status(uuid, text, text);
drop function public.save_packaging_project(uuid, uuid, text, text, date, text);
drop function public.packaging_open_item(uuid);
drop function public.packaging_event(uuid, uuid, uuid, uuid, text, text);
drop function public.require_packaging_office();

drop view public.packaging_item_status;

alter table public.supply_order_lines drop constraint supply_order_lines_packaging_version_fkey;
drop index public.supply_order_lines_packaging_version_idx;
alter table public.supply_order_lines drop column packaging_version_id;

drop table public.packaging_events;
drop table public.packaging_quotes;
drop table public.packaging_files;
drop table public.packaging_samples;
drop table public.packaging_versions;
drop table public.packaging_items;
drop table public.packaging_projects;
