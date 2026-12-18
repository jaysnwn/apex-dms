-- Rollback 0070 (Office TV sales screen) -> 0069.
-- The TV logins stay in auth.users (switched off in profiles); delete them by hand if wanted.
do $do$
begin
  if to_regclass('realtime.messages') is not null then
    drop policy if exists "tv screens hear their own channel" on realtime.messages;
  end if;
end
$do$;
drop trigger zz_tv_on_order on public.orders;

drop function public.tv_attach_login(uuid, text);
drop function public.tv_my_topic();
drop function public.tv_on_order();
drop function public.tv_snapshot();

drop table public.tv_screens;
