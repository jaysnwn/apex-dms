ERROR:  deadlock detected
DETAIL:  Process 4012 waits for AccessExclusiveLock on tuple (19,10) of relation 58390 of database 57788; blocked by process 4002.
Process 4002 waits for ShareLock on transaction 5312; blocked by process 4000.
Process 4000 waits for ShareLock on transaction 5314; blocked by process 4004.
Process 4004 waits for AccessExclusiveLock on tuple (19,10) of relation 58390 of database 57788; blocked by process 4012.
HINT:  See server log for query details.
CONTEXT:  SQL statement "SELECT 1 from public.retailers where id = p_retailer_id for update"
PL/pgSQL function record_payment(uuid,numeric,payment_method,date,text,date,text,text,jsonb,uuid,uuid,uuid,boolean) line 47 at PERFORM
