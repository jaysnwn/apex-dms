-- Rollback 0067 (supplier quotations) -> 0066. Refuses while any request for quotation exists.
do $$
begin
  if exists (select 1 from public.rfqs) then
    raise exception 'Rollback refused: requests for quotation exist';
  end if;
end $$;

drop function public.cancel_rfq(uuid, text);
drop function public.award_rfq(uuid, uuid);
drop function public.delete_rfq_quote(uuid);
drop function public.save_rfq_quote(uuid, uuid, uuid, date, text, numeric, numeric, integer, date, text, text);
drop function public.save_rfq(uuid, uuid, numeric, date, text);
drop function public.rfq_open(uuid);
alter table public.rfqs drop constraint rfqs_awarded_quote_fkey;
drop table public.rfq_quotes;
drop table public.rfqs;
delete from public.number_series where doc_type = 'RFQ';
