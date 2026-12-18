#!/usr/bin/env bash
# Eleven kinds of office work on one shop at the same moment: edits, payments, returns,
# replacements, write-offs, re-allocations, new invoices, date changes, 25 of each. Before 0062
# about 160 of them were refused with "deadlock detected"; now none may be, and no
# invoice may end below zero.
# Usage: PGHOST=/tmp PGPORT=5544 PGUSER=postgres tests/db/concurrency_one_shop.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
DB=apex_shop_$$
psql -q -d postgres -c "create database $DB" >/dev/null
psql -q -d postgres -c "alter database $DB set timezone to 'Asia/Kolkata'" >/dev/null
OUT=$(mktemp -d)
trap 'psql -q -d postgres -c "drop database if exists $DB" >/dev/null; rm -rf "$OUT"' EXIT
S="psql -q -X -v ON_ERROR_STOP=1 -d $DB"
$S -f tests/db/supabase_stubs.sql >/dev/null
for f in supabase/migrations/*.sql; do $S -1 -f "$f" >/dev/null 2>&1; done
psql -q -d postgres -c "alter database $DB set app.tenant_id = 'a9e70000-0000-4000-8000-000000000001'" >/dev/null
for t in m0_security m1_inventory m2_sales_payments; do $S -f tests/db/${t}_test.sql >/dev/null 2>&1; done   # people and products
P="psql -q -X -tA -d $DB"
$P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into public.retailers (shop_name, mobile, billing_city, billing_state_code) values ('Busy Shop', '9311100095', 'Sangamner', '27');
create table public.zz (k text, v uuid);
insert into zz select 'shop', id from public.retailers where mobile = '9311100095';
insert into zz select 'wh', w.id from public.warehouses w where w.purpose is null and w.is_active order by created_at limit 1;
insert into public.stock_movements (product_id, warehouse_id, movement_type, qty, reason) select '30000000-0000-0000-0000-000000000002', v, 'stock_in', 5000, 't' from zz where k='wh';
grant all on zz to authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
do $$ declare o uuid; i uuid; n int; begin
 for n in 1..12 loop
  o := public.save_quotation(null, (select v from zz where k='shop'), 15, null, jsonb_build_array(jsonb_build_object('product_id','30000000-0000-0000-0000-000000000002','qty',60)));
  i := public.confirm_order(o, true, true); perform public.dispatch_invoice(i, (select v from zz where k='wh'), null);
  insert into zz values ('inv', i);
 end loop;
 for n in 1..60 loop
  o := public.save_quotation(null, (select v from zz where k='shop'), 15, null, jsonb_build_array(jsonb_build_object('product_id','30000000-0000-0000-0000-000000000002','qty',1)));
  insert into zz values ('quote', o);
 end loop;
 for n in 1..5 loop perform public.record_payment((select v from zz where k='shop'), 50, 'cash', p_client_uuid => gen_random_uuid()); end loop;
end $$;
reset role;
insert into zz select 'pay', id from public.payments where retailer_id = (select v from zz where k='shop');
SQL
login="select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false); set role authenticated;"
inv="(select v from zz where k='inv' order by random() limit 1)"
run() { { echo "$login"; for n in $(seq 1 25); do echo "$2"; done; } | $P > "$OUT/$1" 2>&1 & }
run edit1 "with x as (select $inv id) select public.edit_invoice(x.id, (select jsonb_agg(jsonb_build_object('invoice_line_id', l.id, 'product_id', l.product_id, 'qty', l.qty, 'unit_price', l.unit_price + 1, 'discount_pct', l.discount_pct)) from public.invoice_lines l where l.invoice_id = x.id), 'test') from x;"
run edit2 "with x as (select $inv id) select public.edit_invoice(x.id, (select jsonb_agg(jsonb_build_object('invoice_line_id', l.id, 'product_id', l.product_id, 'qty', l.qty + 1, 'unit_price', l.unit_price, 'discount_pct', l.discount_pct)) from public.invoice_lines l where l.invoice_id = x.id), 'test') from x;"
run pay1 "select public.record_payment((select v from zz where k='shop'), 20, 'cash', p_client_uuid => gen_random_uuid());"
run pay2 "select public.record_payment((select v from zz where k='shop'), 20, 'cash', p_client_uuid => gen_random_uuid());"
run cn "with x as (select $inv id) select public.create_credit_note(x.id, 'test', true, (select jsonb_agg(jsonb_build_object('invoice_line_id', l.id, 'qty', 1)) from public.invoice_lines l where l.invoice_id = x.id)) from x;"
run ret "with x as (select $inv id) select public.record_shop_return((select v from zz where k='shop'), (select jsonb_agg(jsonb_build_object('invoice_line_id', l.id, 'qty', 1, 'condition','good')) from public.invoice_lines l where l.invoice_id = x.id)) from x;"
run wo "select public.write_off_invoice($inv, 1, 'rounding');"
run re "select public.reallocate_payment((select v from zz where k='pay' order by random() limit 1), null);"
run swap "with x as (select $inv id) select public.record_return((select v from zz where k='shop'), (select jsonb_agg(jsonb_build_object('invoice_line_id', l.id, 'qty', 1, 'condition','damaged','give','replacement')) from public.invoice_lines l where l.invoice_id = x.id)) from x;"
run conf "select public.confirm_order((select v from zz where k='quote' and not exists (select 1 from public.invoices i where i.order_id = v) order by random() limit 1), true, true);"
run date "select public.change_invoice_date($inv, (now() at time zone 'Asia/Kolkata')::date - (random()*3)::int, 'test');"
wait
dead=$(cat "$OUT"/* | grep -c "deadlock detected" || true)
other=$(cat "$OUT"/* | grep ERROR | grep -v -E "deadlock detected|written off|has a return|already the invoice date|Someone else is changing|can still be returned|can be replaced|waiting for a replacement|Nothing is left|cannot be after|financial year|Only ₹" || true)
below=$($P -c "select count(*) from public.invoice_balances where balance < 0")
neg=$($P -c "select count(*) from public.stock_on_hand where on_hand < 0")
echo "   deadlocks: $dead, invoices below zero: $below, stock below zero: $neg"
[ -z "$other" ] || { echo "FAIL: $other" | head -5; exit 1; }
[ "$dead" = "0" ] && [ "$below" = "0" ] && [ "$neg" = "0" ] || { echo "FAIL"; exit 1; }
echo "ok  one shop, everyone at once"
