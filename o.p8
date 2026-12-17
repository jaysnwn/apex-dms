ERROR:  deadlock detected
DETAIL:  Process 4066 waits for AccessExclusiveLock on tuple (19,10) of relation 58390 of database 57788; blocked by process 4068.
Process 4068 waits for ShareLock on transaction 5323; blocked by process 4069.
Process 4069 waits for AccessExclusiveLock on tuple (14,2) of relation 58502 of database 57788; blocked by process 4072.
Process 4072 waits for ShareLock on transaction 5321; blocked by process 4076.
Process 4076 waits for AccessExclusiveLock on tuple (19,10) of relation 58390 of database 57788; blocked by process 4066.
HINT:  See server log for query details.
CONTEXT:  SQL statement "SELECT 1 from public.retailers where id = p_retailer_id for update"
PL/pgSQL function record_payment(uuid,numeric,payment_method,date,text,date,text,text,jsonb,uuid,uuid,uuid,boolean) line 47 at PERFORM
