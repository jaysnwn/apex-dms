ERROR:  deadlock detected
DETAIL:  Process 4069 waits for ShareLock on transaction 5321; blocked by process 4076.
Process 4076 waits for ShareLock on transaction 5323; blocked by process 4069.
HINT:  See server log for query details.
CONTEXT:  while locking tuple (14,2) in relation "invoices"
PL/pgSQL function fifo_allocate(uuid) line 14 at FOR over SELECT rows
SQL statement "SELECT public.fifo_allocate(v_id)"
PL/pgSQL function record_payment(uuid,numeric,payment_method,date,text,date,text,text,jsonb,uuid,uuid,uuid,boolean) line 77 at PERFORM
