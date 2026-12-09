-- =============================================================================
-- ROLLBACK of 0047 back to 0046. Run as ONE transaction.
--
-- Removes write-offs: every invoice owes again what was written off. The rows
-- are kept in the audit log. Definitions go back exactly to 0040/0046.
-- =============================================================================

drop trigger if exists credit_notes_write_off_guard on public.credit_notes;
drop trigger if exists invoices_write_off_guard on public.invoices;
drop function if exists public.write_off_guard();
drop function if exists public.write_off_invoice(uuid, numeric, text, text);
drop function if exists public.undo_write_off(uuid, text);

create or replace function public.invoice_open_amount(p_invoice_id uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select i.grand_total
       - coalesce((select sum(grand_total) from public.credit_notes where invoice_id = i.id and status = 'issued'), 0)
       - coalesce((select sum(a.amount) from public.payment_allocations a join public.payments p on p.id = a.payment_id
                    where a.invoice_id = i.id and p.status in ('received', 'cheque_pending')), 0)
    from public.invoices i where i.id = p_invoice_id
$$;

create or replace view public.invoice_balances
with (security_invoker = true) as
select i.id as invoice_id, i.invoice_no, i.retailer_id, i.invoice_date, i.credit_days, i.due_date,
       i.grand_total,
       coalesce(cn.credited, 0)                                           as credited,
       coalesce(pa.paid, 0)                                               as paid,
       coalesce(pa.pending, 0)                                            as cheque_pending,
       i.grand_total - coalesce(cn.credited, 0) - coalesce(pa.paid, 0)    as balance,
       current_date - i.due_date                                          as days_past_due,
       case
         when i.grand_total - coalesce(cn.credited, 0) - coalesce(pa.paid, 0) <= 0 then 'paid'
         when current_date < i.due_date then 'not_yet_due'
         when current_date = i.due_date then 'due'
         else 'overdue'
       end as due_status,
       case
         when i.grand_total - coalesce(cn.credited, 0) - coalesce(pa.paid, 0) <= 0 then null
         when current_date < i.due_date then null
         when current_date - i.due_date <= 15 then '0-15'
         when current_date - i.due_date <= 30 then '16-30'
         when current_date - i.due_date <= 45 then '31-45'
         else '45+'
       end as ageing_bucket
  from public.invoices i
  left join (
    select invoice_id, sum(grand_total) as credited
      from public.credit_notes where status = 'issued' group by invoice_id
  ) cn on cn.invoice_id = i.id
  left join (
    select a.invoice_id,
           sum(a.amount) filter (where p.status = 'received')       as paid,
           sum(a.amount) filter (where p.status = 'cheque_pending') as pending
      from public.payment_allocations a
      join public.payments p on p.id = a.payment_id
     group by a.invoice_id
  ) pa on pa.invoice_id = i.id
 where i.status = 'issued';

create or replace view public.retailer_ledger with (security_invoker = true) as
 SELECT i.retailer_id,
    i.invoice_date AS entry_date,
    i.created_at,
    'invoice'::text AS kind,
    i.id AS doc_id,
    i.invoice_no AS doc_no,
    'Invoice · due '::text || to_char(i.due_date::timestamp with time zone, 'DD Mon YYYY'::text) AS narration,
    i.grand_total AS debit,
    0::numeric AS credit
   FROM invoices i
  WHERE i.status = 'issued'::invoice_status
UNION ALL
 SELECT c.retailer_id,
    c.note_date AS entry_date,
    c.created_at,
    'credit_note'::text AS kind,
    c.id AS doc_id,
    c.credit_note_no AS doc_no,
    'Return · '::text || c.reason AS narration,
    0 AS debit,
    c.grand_total AS credit
   FROM credit_notes c
  WHERE c.status = 'issued'::credit_note_status
UNION ALL
 SELECT p.retailer_id,
    p.payment_date AS entry_date,
    p.created_at,
    'payment'::text AS kind,
    p.id AS doc_id,
    p.receipt_no AS doc_no,
    (initcap(replace(p.method::text, '_'::text, ' '::text)) || COALESCE(' · '::text || p.reference_no, ''::text)) ||
        CASE
            WHEN p.status = 'cheque_pending'::payment_status THEN ' (cheque not yet cleared)'::text
            ELSE ''::text
        END AS narration,
    0 AS debit,
    p.amount AS credit
   FROM payments p
  WHERE p.status = ANY (ARRAY['received'::payment_status, 'cheque_pending'::payment_status])
UNION ALL
 SELECT f.retailer_id,
    f.refund_date AS entry_date,
    f.created_at,
    'refund'::text AS kind,
    f.id AS doc_id,
    f.refund_no AS doc_no,
    ('Money given back · '::text || initcap(f.method::text)) || COALESCE(' · '::text || f.reference_no, ''::text) AS narration,
    f.amount AS debit,
    0::numeric AS credit
   FROM retailer_refunds f
  WHERE f.status = 'issued'::text;

drop function public.account_statement(text, uuid, date, date);
create function public.account_statement(p_scope text, p_id uuid, p_from date default null, p_to date default null)
returns table (
  shop_position   integer,
  retailer_id     uuid,
  code            text,
  shop_name       text,
  owner_name      text,
  mobile          text,
  gstin           text,
  billing_address text,
  billing_city    text,
  credit_days     integer,
  credit_limit    numeric,
  retailer_status text,
  territory_id    uuid,
  territory_name  text,
  route_id        uuid,
  route_name      text,
  route_code      text,
  town_id         uuid,
  town_name       text,
  opening         numeric,
  invoiced        numeric,
  carried_over    numeric,
  credit_notes    numeric,
  collected       numeric,
  closing         numeric,
  bills_due       numeric,
  advance         numeric,
  overdue         numeric,
  entries         integer,
  unverified      numeric,
  refunded        numeric
)
language plpgsql stable security invoker set search_path = public as $$
#variable_conflict use_column
declare
  v_to date := coalesce(p_to, (now() at time zone 'Asia/Kolkata')::date);
begin
  if p_from is not null and p_from > v_to then
    raise exception 'The start date is after the end date' using errcode = '22023';
  end if;

  return query
  with s as (
    select * from public.statement_retailers(p_scope, p_id)
  ), inv as (
    select i.id, i.retailer_id, i.invoice_date, i.due_date, i.grand_total, i.is_opening
      from public.invoices i join s on s.retailer_id = i.retailer_id
     where i.status = 'issued' and i.invoice_date <= v_to
  ), cn as (
    select c.invoice_id, c.retailer_id, c.note_date, c.grand_total
      from public.credit_notes c join s on s.retailer_id = c.retailer_id
     where c.status = 'issued' and c.note_date <= v_to
  ), pay as (
    select p.id, p.retailer_id, p.payment_date, p.amount, p.verified_at
      from public.payments p join s on s.retailer_id = p.retailer_id
     where p.status = 'received' and p.payment_date <= v_to
  ), rf as (
    select f.id, f.retailer_id, f.refund_date, f.amount
      from public.retailer_refunds f join s on s.retailer_id = f.retailer_id
     where f.status = 'issued' and f.refund_date <= v_to
  ), alloc as (
    -- both the payment and the bill (or the refund) exist by the end date
    select a.invoice_id, a.payment_id, a.amount
      from public.payment_allocations a
      join pay on pay.id = a.payment_id
      join inv on inv.id = a.invoice_id
    union all
    select null::uuid, a.payment_id, a.amount
      from public.payment_allocations a
      join pay on pay.id = a.payment_id
      join rf on rf.id = a.refund_id
  ), cn_inv as (
    select invoice_id, sum(grand_total) as amount from cn group by invoice_id
  ), al_inv as (
    select invoice_id, sum(amount) as amount from alloc where invoice_id is not null group by invoice_id
  ), al_pay as (
    select payment_id, sum(amount) as amount from alloc group by payment_id
  ), bills as (
    select b.retailer_id,
           sum(greatest(b.balance, 0)) as due,
           sum(greatest(b.balance, 0)) filter (where b.due_date < v_to) as overdue
      from (select inv.retailer_id, inv.due_date,
                   inv.grand_total - coalesce(c.amount, 0) - coalesce(a.amount, 0) as balance
              from inv
              left join cn_inv c on c.invoice_id = inv.id
              left join al_inv a on a.invoice_id = inv.id) b
     group by b.retailer_id
  ), i_agg as (
    select retailer_id,
           sum(grand_total) filter (where invoice_date < p_from) as before,
           sum(grand_total) filter (where p_from is null or invoice_date >= p_from) as period,
           sum(grand_total) filter (where is_opening and (p_from is null or invoice_date >= p_from)) as carried,
           count(*) filter (where p_from is null or invoice_date >= p_from) as n
      from inv group by retailer_id
  ), c_agg as (
    select retailer_id,
           sum(grand_total) filter (where note_date < p_from) as before,
           sum(grand_total) filter (where p_from is null or note_date >= p_from) as period,
           count(*) filter (where p_from is null or note_date >= p_from) as n
      from cn group by retailer_id
  ), p_agg as (
    select pay.retailer_id,
           sum(pay.amount) filter (where pay.payment_date < p_from) as before,
           sum(pay.amount) filter (where p_from is null or pay.payment_date >= p_from) as period,
           count(*) filter (where p_from is null or pay.payment_date >= p_from) as n,
           sum(pay.amount - coalesce(ap.amount, 0)) as advance,
           sum(pay.amount) filter (where pay.verified_at is null) as unverified
      from pay left join al_pay ap on ap.payment_id = pay.id
     group by pay.retailer_id
  ), r_agg as (
    select retailer_id,
           sum(amount) filter (where refund_date < p_from) as before,
           sum(amount) filter (where p_from is null or refund_date >= p_from) as period,
           count(*) filter (where p_from is null or refund_date >= p_from) as n
      from rf group by retailer_id
  ), agg as (
    select s.retailer_id,
           coalesce(i.before, 0) - coalesce(c.before, 0) - coalesce(p.before, 0) + coalesce(r.before, 0) as opening,
           coalesce(i.period, 0) as invoiced,
           coalesce(i.carried, 0) as carried_over,
           coalesce(c.period, 0) as credit_notes,
           coalesce(p.period, 0) as collected,
           coalesce(r.period, 0) as refunded,
           coalesce(b.due, 0) as bills_due,
           coalesce(b.overdue, 0) as overdue,
           coalesce(p.advance, 0) as advance,
           (coalesce(i.n, 0) + coalesce(c.n, 0) + coalesce(p.n, 0) + coalesce(r.n, 0))::integer as entries,
           coalesce(p.unverified, 0) as unverified
      from s
      left join i_agg i on i.retailer_id = s.retailer_id
      left join c_agg c on c.retailer_id = s.retailer_id
      left join p_agg p on p.retailer_id = s.retailer_id
      left join r_agg r on r.retailer_id = s.retailer_id
      left join bills b on b.retailer_id = s.retailer_id
  )
  select s.shop_position, s.retailer_id, r.code, r.shop_name, r.owner_name, r.mobile, r.gstin, r.billing_address, r.billing_city,
         r.credit_days, r.credit_limit, r.status::text,
         s.territory_id, s.territory_name, s.route_id, s.route_name, s.route_code, s.town_id, s.town_name,
         a.opening, a.invoiced, a.carried_over, a.credit_notes, a.collected,
         a.opening + a.invoiced - a.credit_notes - a.collected + a.refunded,
         a.bills_due, a.advance, a.overdue, a.entries, a.unverified, a.refunded
    from s
    join public.retailers r on r.id = s.retailer_id
    join agg a on a.retailer_id = s.retailer_id
   order by s.shop_position;
end $$;

create or replace function public.account_statement_entries(p_scope text, p_id uuid, p_from date default null, p_to date default null)
returns table (
  line_no       bigint,
  shop_position integer,
  retailer_id   uuid,
  entry_date    date,
  kind          text,
  doc_id        uuid,
  doc_no        text,
  method        text,
  reference_no  text,
  reason        text,
  is_opening    boolean,
  due_date      date,
  against       text,
  on_account    numeric,
  debit         numeric,
  credit        numeric,
  balance       numeric
)
language plpgsql stable security invoker set search_path = public as $$
#variable_conflict use_column
declare
  v_to date := coalesce(p_to, (now() at time zone 'Asia/Kolkata')::date);
begin
  if p_from is not null and p_from > v_to then
    raise exception 'The start date is after the end date' using errcode = '22023';
  end if;

  return query
  with s as (
    select * from public.statement_retailers(p_scope, p_id)
  ), inv as (
    select i.* from public.invoices i join s on s.retailer_id = i.retailer_id
     where i.status = 'issued' and i.invoice_date <= v_to
  ), cn as (
    select c.* from public.credit_notes c join s on s.retailer_id = c.retailer_id
     where c.status = 'issued' and c.note_date <= v_to
  ), pay as (
    select p.* from public.payments p join s on s.retailer_id = p.retailer_id
     where p.status = 'received' and p.payment_date <= v_to
  ), rf as (
    select f.* from public.retailer_refunds f join s on s.retailer_id = f.retailer_id
     where f.status = 'issued' and f.refund_date <= v_to
  ), alloc as (
    select a.payment_id, a.amount, inv.invoice_no as doc_no, inv.invoice_date as doc_date
      from public.payment_allocations a
      join pay on pay.id = a.payment_id
      join inv on inv.id = a.invoice_id
    union all
    select a.payment_id, a.amount, rf.refund_no, rf.refund_date
      from public.payment_allocations a
      join pay on pay.id = a.payment_id
      join rf on rf.id = a.refund_id
  ), al_pay as (
    select payment_id, sum(amount) as amount,
           string_agg(doc_no, ', ' order by doc_date, doc_no) as against
      from alloc group by payment_id
  ), opening as (
    select s.retailer_id, coalesce(sum(x.amount), 0) as amount
      from s
      left join (select retailer_id, grand_total as amount from inv where invoice_date < p_from
                 union all select retailer_id, -grand_total from cn where note_date < p_from
                 union all select retailer_id, -amount from pay where payment_date < p_from
                 union all select retailer_id, amount from rf where refund_date < p_from) x on x.retailer_id = s.retailer_id
     group by s.retailer_id
  ), e as (
    select inv.retailer_id, inv.invoice_date as entry_date, inv.created_at, 'invoice'::text as kind, inv.id as doc_id,
           inv.invoice_no as doc_no, null::text as method, null::text as reference_no, null::text as reason,
           inv.is_opening, inv.due_date, null::text as against, null::numeric as on_account,
           inv.grand_total as debit, 0::numeric as credit
      from inv where p_from is null or inv.invoice_date >= p_from
    union all
    select cn.retailer_id, cn.note_date, cn.created_at, 'credit_note', cn.id, cn.credit_note_no, null, null, cn.reason,
           false, null::date, i.invoice_no, null::numeric,
           0::numeric, cn.grand_total
      from cn left join inv i on i.id = cn.invoice_id
     where p_from is null or cn.note_date >= p_from
    union all
    select pay.retailer_id, pay.payment_date, pay.created_at, 'payment', pay.id, pay.receipt_no, pay.method::text, pay.reference_no, null,
           false, null::date,
           ap.against, pay.amount - coalesce(ap.amount, 0),
           0::numeric, pay.amount
      from pay left join al_pay ap on ap.payment_id = pay.id
     where p_from is null or pay.payment_date >= p_from
    union all
    select rf.retailer_id, rf.refund_date, rf.created_at, 'refund', rf.id, rf.refund_no, rf.method::text, rf.reference_no, rf.notes,
           false, null::date, null::text, null::numeric,
           rf.amount, 0::numeric
      from rf where p_from is null or rf.refund_date >= p_from
  )
  select row_number() over (order by s.shop_position, e.entry_date, e.created_at, e.doc_id),
         s.shop_position, e.retailer_id, e.entry_date, e.kind, e.doc_id, e.doc_no, e.method, e.reference_no, e.reason,
         e.is_opening, e.due_date, e.against, e.on_account, e.debit, e.credit,
         o.amount + sum(e.debit - e.credit) over (partition by e.retailer_id order by e.entry_date, e.created_at, e.doc_id
                                                  rows between unbounded preceding and current row)
    from e
    join s on s.retailer_id = e.retailer_id
    join opening o on o.retailer_id = e.retailer_id
   order by 1;
end $$;

revoke all on function public.account_statement(text, uuid, date, date) from public, anon;
grant execute on function public.account_statement(text, uuid, date, date) to authenticated;

create or replace function public.incentive_shops(p_salesman uuid, p_month date)
 RETURNS TABLE(retailer_id uuid, code text, shop_name text, city text, mobile text, invoices integer, billed_taxable numeric, billed_total numeric, due_amount numeric, due_collected numeric, unpaid numeric, next_deadline date, status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_from date := date_trunc('month', p_month)::date;
  v_to   date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_s    public.incentive_schemes;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not (public.has_role('super_admin', 'manager') or (public.has_role('salesman') and p_salesman = auth.uid())) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  v_s := public.incentive_scheme_for(v_from);

  return query
  with shops as (
    select r.id, r.code, r.shop_name, r.billing_city, r.mobile
      from public.retailers r
      left join public.routes rt on rt.id = r.route_id
     where r.salesman_id = p_salesman or rt.default_salesman_id = p_salesman
  ), inv as (
    select i.id, i.retailer_id, i.invoice_date, i.grand_total, i.taxable_total,
           coalesce((select sum(c.taxable_total) from public.credit_notes c where c.invoice_id = i.id and c.status = 'issued'), 0) as cn_taxable,
           coalesce((select sum(c.grand_total) from public.credit_notes c where c.invoice_id = i.id and c.status = 'issued'), 0) as cn_total,
           -- paid on time = received payments dated within the allowed days
           coalesce((select sum(a.amount) from public.payment_allocations a join public.payments p on p.id = a.payment_id
                      where a.invoice_id = i.id and p.status = 'received' and p.verified_at is not null and p.payment_date <= i.invoice_date + v_s.smart_pay_days), 0) as paid_on_time
      from public.invoices i
     where i.status = 'issued' and i.invoice_date between v_from and v_to
       and i.retailer_id in (select id from shops)
  ), due as (
    -- every bill due on or before month end, at what was still owed on the 1st
    select d.retailer_id, sum(d.owed) as owed, sum(least(d.owed, d.paid)) as collected
      from (
        select i.retailer_id,
               greatest(i.grand_total
                 - coalesce((select sum(c.grand_total) from public.credit_notes c where c.invoice_id = i.id and c.status = 'issued' and c.note_date <= v_to), 0)
                 - coalesce((select sum(a.amount) from public.payment_allocations a join public.payments p on p.id = a.payment_id
                              where a.invoice_id = i.id and p.status = 'received' and p.payment_date < v_from), 0), 0) as owed,
               coalesce((select sum(a.amount) from public.payment_allocations a join public.payments p on p.id = a.payment_id
                          where a.invoice_id = i.id and p.status = 'received' and p.verified_at is not null and p.payment_date between v_from and v_to), 0) as paid
          from public.invoices i
         where i.status = 'issued' and i.due_date <= v_to and i.invoice_date <= v_to
           and i.retailer_id in (select id from shops)
      ) d
     where d.owed > 0
     group by d.retailer_id
  ), agg as (
    select inv.retailer_id,
           count(*)::int as n,
           sum(inv.taxable_total - inv.cn_taxable) as taxable,
           sum(inv.grand_total - inv.cn_total) as total,
           sum(greatest(inv.grand_total - inv.cn_total - inv.paid_on_time, 0)) as unpaid_on_time,
           bool_or(inv.grand_total - inv.cn_total - inv.paid_on_time > 0.99 and inv.invoice_date + v_s.smart_pay_days < v_today) as late,
           min(inv.invoice_date + v_s.smart_pay_days) filter (where inv.grand_total - inv.cn_total - inv.paid_on_time > 0.99) as deadline
      from inv group by inv.retailer_id
  )
  select s.id, s.code, s.shop_name, s.billing_city, s.mobile,
         coalesce(a.n, 0), round(coalesce(a.taxable, 0), 2), round(coalesce(a.total, 0), 2),
         round(coalesce(du.owed, 0), 2), round(coalesce(du.collected, 0), 2),
         round(coalesce(a.unpaid_on_time, 0), 2), a.deadline,
         case
           when a.retailer_id is null or coalesce(a.taxable, 0) <= 0 then 'not_billed'
           when a.taxable < v_s.smart_min_purchase then 'below_min'
           when a.late then 'missed'
           when a.unpaid_on_time > 0.99 then 'on_track'
           else 'smart'
         end
    from shops s left join agg a on a.retailer_id = s.id left join due du on du.retailer_id = s.id
   order by s.shop_name;
end $function$;


drop table public.invoice_write_offs;

do $$
begin
  if to_regclass('public.invoice_write_offs') is not null then
    raise exception 'rollback 0047: table still there';
  end if;
end $$;
