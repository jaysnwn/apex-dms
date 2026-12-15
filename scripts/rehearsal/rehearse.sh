#!/usr/bin/env bash
# Upgrade rehearsal on a copy of PRODUCTION data. Production is only read.
#
#   SOURCE_URL   production connection string (read-only use: pg_dump + SELECTs)
#   RESTORE_URL  an EMPTY scratch Postgres 17 database (the CI service)
#   SKIP_DUMP=1  for testing: RESTORE_URL already holds a copy of production
#
# 1. dump production (one consistent read-only snapshot) and restore it into
#    the scratch database WITH owners and grants, plus production's ensure_rls
#    event trigger (database-level, so not in a schema dump)
# 2. check the restore is identical to production (row counts + checksums)
# 3. record: schema fingerprint, business totals, a checksum of every row,
#    and what every existing login can see through row-level security
# 4. apply the migrations production has not had yet (found by name in
#    supabase_migrations.schema_migrations, exactly as scripts/deploy/migrate.sh
#    finds them), oldest first, each in one transaction with its record line
# 5. check: every old row unchanged, every row stamped Apex, business totals
#    equal, every login sees the same as before
# 6. roll back what step 4 applied, newest first, with each migration's own
#    rollback script, and check schema, totals and every row are exactly as
#    before the upgrade
# The repository is public, so this prints only PASS/FAIL, table names and
# counts: never data, amounts or names.
set -euo pipefail
: "${RESTORE_URL:?}"
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
APEX=a9e70000-0000-4000-8000-000000000001
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
SUMMARY=${GITHUB_STEP_SUMMARY:-$WORK/summary.md}
FAILS=0
log()  { echo "[$(date -u +%H:%M:%S)] $*"; }
pass() { log "PASS  $*"; echo "| $* | PASS |" >> "$SUMMARY"; }
fail() { log "FAIL  $*"; echo "| $* | **FAIL** |" >> "$SUMMARY"; FAILS=$((FAILS + 1)); }
Q()    { psql "$RESTORE_URL" -X -qAt -v ON_ERROR_STOP=1 "$@"; }
{ echo "### Upgrade rehearsal on production data"; echo; echo "| Check | Result |"; echo "|---|---|"; } >> "$SUMMARY"

if [ "${SKIP_DUMP:-}" != 1 ]; then
  : "${SOURCE_URL:?}"
  NO_DATA=(auth.sessions auth.refresh_tokens auth.flow_state auth.one_time_tokens
           auth.mfa_challenges auth.audit_log_entries auth.mfa_amr_claims)
  EXCLUDE=(); for t in "${NO_DATA[@]}"; do EXCLUDE+=(--exclude-table-data="$t"); done
  # One snapshot for both the fingerprint and the dump (as backup.sh does), so
  # work done on production meanwhile (sales, the device heartbeat of 0056)
  # cannot make the copy look different from production.
  mkfifo "$WORK/in"
  psql "$SOURCE_URL" -X -qAt -v ON_ERROR_STOP=1 < "$WORK/in" > "$WORK/holder.out" 2> "$WORK/holder.err" &
  HOLDER=$!
  exec 3> "$WORK/in"
  echo "begin isolation level repeatable read read only; select pg_export_snapshot();" >&3
  for _ in $(seq 1 60); do [ -s "$WORK/holder.out" ] && break; sleep 1; done
  SNAP=$(head -n1 "$WORK/holder.out")
  if [ -z "$SNAP" ]; then cat "$WORK/holder.err" >&2; echo "::error::Could not open a read-only snapshot of production." >&2; exit 1; fi
  psql "$SOURCE_URL" -X -qAt -v ON_ERROR_STOP=1 \
    -c "begin isolation level repeatable read read only" -c "set transaction snapshot '$SNAP'" \
    -f "$ROOT/scripts/backup/fingerprint.sql" -c "commit" > "$WORK/source.txt"
  pg_dump "$SOURCE_URL" --snapshot="$SNAP" --format=custom \
    --schema=public --schema=auth --schema=storage --schema=supabase_migrations --schema=mt_rollback \
    "${EXCLUDE[@]}" --file="$WORK/db.dump"
  echo "commit;" >&3; exec 3>&-; wait "$HOLDER" || true
  log "production dumped ($(du -h "$WORK/db.dump" | cut -f1)), read-only, snapshot $SNAP"
  Q -f "$HERE/prep.sql"
  set +e; pg_restore --dbname="$RESTORE_URL" "$WORK/db.dump" 2> "$WORK/restore.err"; set -e
  ERRS=$(grep -c "^pg_restore: error" "$WORK/restore.err" || true)
  log "restored with owners and grants, $ERRS error(s)"
  [ "$ERRS" = 0 ] || grep "^pg_restore: error" "$WORK/restore.err" | sed 's/DETAIL.*//' | head -20
  Q -c "create event trigger ensure_rls on ddl_command_end when tag in ('CREATE TABLE','CREATE TABLE AS','SELECT INTO') execute function public.rls_auto_enable()"
  Q -f "$ROOT/scripts/backup/fingerprint.sql" > "$WORK/restored.txt"
  if diff -q "$WORK/source.txt" "$WORK/restored.txt" >/dev/null; then
    pass "Copy identical to production ($(wc -l < "$WORK/source.txt") tables, $(awk -F'|' '{s+=$2} END {print s}' "$WORK/source.txt") rows)"
  else
    fail "Copy identical to production"; diff "$WORK/source.txt" "$WORK/restored.txt" | cut -d'|' -f1,2 || true
  fi
fi

VERSION=$(Q -c "select max(version) from supabase_migrations.schema_migrations" 2>/dev/null || echo "?")
log "schema version before: $VERSION"

# 3. before
Q -f "$ROOT/tests/db/schema_fingerprint.sql" > "$WORK/schema0.txt"
Q -f "$HERE/functions.sql" > "$WORK/fn0.txt"
Q -f "$ROOT/tests/db/snapshot.sql" > "$WORK/biz0.json"
# The businesses on production before the upgrade (APEX TRADING CO. and, since
# 12 Dec 2026, CONQRETE CORP): the upgrade must neither add nor remove one.
TEN0=$(Q -c "select count(*) from public.tenants")
Q -f "$HERE/rows_before.sql"
Q -v phase=before -f "$HERE/visible.sql"
log "recorded: $(Q -c 'select count(*) from rh.rows') rows in $(Q -c 'select count(*) from rh.cols') tables, $(Q -c "select count(distinct who) from rh.visible") logins"

# 4. upgrade: only what production is missing, in file order
APPLIED=$(Q -c "select coalesce(string_agg(name, '|'), '') from supabase_migrations.schema_migrations where name is not null")
PENDING=(); ROLLBACKS=()
for f in "$ROOT"/supabase/migrations/*.sql; do
  base=$(basename "$f" .sql); version=${base%%_*}; name=${base#*_}
  case "|$APPLIED|" in *"|$name|"*) continue ;; esac
  PENDING+=("$f")
  rb=$(ls "$ROOT"/supabase/rollback/"${version}"_to_*_down.sql 2>/dev/null | head -1 || true)
  if [ -z "$rb" ]; then fail "Migration $name has a rollback script"; fi
  ROLLBACKS+=("$rb")
done
log "pending on production: ${#PENDING[@]} migration(s)"
APPLIED_N=0
if [ "$FAILS" = 0 ]; then
  for f in "${PENDING[@]}"; do
    base=$(basename "$f" .sql); version=${base%%_*}; name=${base#*_}
    s=$(date +%s%N)
    if Q -1 -f "$f" -c "insert into supabase_migrations.schema_migrations (version, name) values ('$version', '$name') on conflict (version) do nothing" > "$WORK/m.out" 2>&1; then
      APPLIED_N=$((APPLIED_N + 1))
      log "migration $name applied in $(( ($(date +%s%N) - s) / 1000000 )) ms"
    else
      fail "Migration $name applies"; sed -n '1,15p' "$WORK/m.out"; break
    fi
  done
fi
[ "$FAILS" = 0 ] && [ "${#PENDING[@]}" -gt 0 ] && pass "All ${#PENDING[@]} pending migrations applied, each in one transaction ($(basename "${PENDING[0]}" .sql | cut -d_ -f2-) .. $(basename "${PENDING[-1]}" .sql | cut -d_ -f2-))"
[ "${#PENDING[@]}" -gt 0 ] || pass "Nothing pending: production is up to date"

if [ "$FAILS" = 0 ]; then
  # 5. after
  Q -F '|' -f "$HERE/rows_after.sql" > "$WORK/rows.txt"
  BAD=$(awk -F'|' '$4 > 0' "$WORK/rows.txt")
  if [ -z "$BAD" ]; then pass "Every existing row unchanged ($(awk -F'|' '{s+=$2} END {print s}' "$WORK/rows.txt") rows in $(wc -l < "$WORK/rows.txt") tables)"
  else fail "Every existing row unchanged"; echo "$BAD" | cut -d'|' -f1,4 | sed 's/^/  missing or changed: /'; fi
  awk -F'|' '$5 > 0 {print "  rows added by the upgrade: " $1 " +" $5}' "$WORK/rows.txt"

  Q -f "$HERE/ownership.sql" > "$WORK/own.txt"
  NOT_OWNED=$(grep -v '^tables:\|^info:' "$WORK/own.txt" | paste -sd, - || true)
  STAMPED=$(grep '^tables:' "$WORK/own.txt" | cut -d: -f2)
  if [ -z "$NOT_OWNED" ]; then pass "Every row in all $STAMPED business tables belongs to one of the businesses"
  else fail "Every row belongs to a business"; echo "  of no business: $NOT_OWNED"; fi
  grep '^info:' "$WORK/own.txt" | sed 's/^info: /  /' || true

  TEN=$(Q -c "select count(*) from public.tenants")
  # Every membership is to an existing business, and Apex still has its members.
  # A person removed from a business (Users -> Remove, 0036) keeps their profile
  # without a membership, so profiles may outnumber members; that the upgrade
  # changed no membership or profile is proved by "Every existing row unchanged".
  MEM=$(Q -c "select not exists (select 1 from public.tenant_members m where not exists (select 1 from public.tenants t where t.id = m.tenant_id))
                 and exists (select 1 from public.tenant_members where tenant_id = '$APEX')")
  if [ "$TEN" = "$TEN0" ] && [ "$MEM" = t ]; then pass "Same $TEN business(es) as before; every membership is to one of them ($(Q -c "select count(*) from public.tenant_members") members, $(Q -c "select count(*) from public.profiles") profiles)"
  else fail "Same businesses as before, every membership to one of them (before=$TEN0, after=$TEN, memberships ok=$MEM)"; fi

  Q -f "$ROOT/tests/db/snapshot.sql" > "$WORK/biz1.json"
  DIFF=$(jq -rn --slurpfile a "$WORK/biz0.json" --slurpfile b "$WORK/biz1.json" '
    ($a[0]) as $x | ($b[0]) as $y |
    [ ($x | keys[]) as $k | select($k != "row_counts") | select($x[$k] != $y[$k]) | $k ] +
    [ ($x.row_counts | keys[]) as $t | select($x.row_counts[$t] != $y.row_counts[$t]) | "rows of " + $t ] | join(", ")')
  if [ -z "$DIFF" ]; then pass "Business totals identical (sales, payments, stock by product and warehouse, balances, ledger, expenses, number series, audit)"
  else fail "Business totals identical"; echo "  differ: $DIFF"; fi

  Q -v phase=after -f "$HERE/visible.sql"
  # A migration may declare that a role now sees MORE of an object (never fewer,
  # never refused): scripts/rehearsal/expected-visibility.tsv, one line per
  # "version<TAB>role<TAB>object", used only while that migration is pending.
  for f in "${PENDING[@]}"; do
    v=$(basename "$f" .sql); v=${v%%_*}
    grep -v '^#' "$HERE/expected-visibility.tsv" 2>/dev/null | awk -F'\t' -v v="$v" '$1 == v && NF == 3' |
      while IFS=$'\t' read -r ver role obj; do Q -c "insert into rh.expected values ('$ver', '$role', '$obj')" >/dev/null; done
  done
  EXPECTED=$(Q -c "select string_agg(format('login %s (%s) %s: %s -> %s', b.who, r.role, b.obj, b.n, a.n), '; ')
              from rh.visible b join rh.visible a on a.who = b.who and a.obj = b.obj and a.phase = 'after'
              join rh.login_roles r on r.who = b.who
             where b.phase = 'before' and a.n is distinct from b.n and a.n >= 0 and a.n > b.n
               and exists (select 1 from rh.expected e where e.role = r.role and e.obj = b.obj)")
  VIS=$(Q -c "select string_agg(format('login %s %s: %s -> %s', b.who, b.obj, b.n, a.n), '; ')
              from rh.visible b join rh.visible a on a.who = b.who and a.obj = b.obj and a.phase = 'after'
              join rh.login_roles r on r.who = b.who
             where b.phase = 'before' and a.n is distinct from b.n
               and not (a.n >= 0 and a.n > b.n
                        and exists (select 1 from rh.expected e where e.role = r.role and e.obj = b.obj))")
  [ -z "$EXPECTED" ] || log "  declared visibility changes (expected-visibility.tsv): $EXPECTED"
  if [ -z "$VIS" ]; then pass "Every login sees exactly the same records as before ($(Q -c "select count(*) from rh.visible where phase='after'") checks)"
  else fail "Every login sees the same records"; echo "  $VIS"; fi

  # 6. roll back
  for ((i = ${#ROLLBACKS[@]} - 1; i >= 0; i--)); do
    f=${ROLLBACKS[$i]}; base=$(basename "${PENDING[$i]}" .sql)
    if ! Q -1 -f "$f" -c "delete from supabase_migrations.schema_migrations where version = '${base%%_*}'" > "$WORK/r.out" 2>&1; then
      fail "Rollback $(basename "$f") applies"; sed -n '1,15p' "$WORK/r.out"; break
    fi
    log "rolled back $(basename "$f")"
  done
  if [ "$FAILS" = 0 ]; then
    Q -f "$ROOT/tests/db/schema_fingerprint.sql" > "$WORK/schema2.txt"
    Q -f "$HERE/functions.sql" > "$WORK/fn2.txt"
    Q -f "$ROOT/tests/db/snapshot.sql" > "$WORK/biz2.json"
    Q -c "truncate rh.after" -c "drop table rh.after" >/dev/null
    Q -F '|' -f "$HERE/rows_after.sql" > "$WORK/rows2.txt"
    # Functions are compared on their logic: production's copies were stored
    # without comments (stripped by the tool that applied the early migrations),
    # while a rollback restores some from the migration files, comments included.
    FN_CODE=$(join -t'|' -a1 -a2 -e MISSING -o 0,1.3,2.3 "$WORK/fn0.txt" "$WORK/fn2.txt" | awk -F'|' '$2 != $3 {print $1}' | paste -sd, -)
    FN_NOTE=$(join -t'|' -a1 -a2 -e MISSING -o 0,1.2,1.3,2.2,2.3 "$WORK/fn0.txt" "$WORK/fn2.txt" | awk -F'|' '$2 != $4 && $3 == $5 {print $1}' | paste -sd, -)
    OTHER=$(diff "$WORK/schema0.txt" "$WORK/schema2.txt" | grep '^[<>]' | cut -d'|' -f1 | sed 's/^[<>] //' | grep -v '^functions$' | sort -u | paste -sd, - || true)
    ROWDIFF=$(awk -F'|' '$4 > 0 || $5 > 0 {print $1}' "$WORK/rows2.txt" | paste -sd, -)
    if [ -z "$FN_CODE" ] && [ -z "$OTHER" ] && [ -z "$ROWDIFF" ] && cmp -s "$WORK/biz0.json" "$WORK/biz2.json"; then
      pass "Rollback of all ${#PENDING[@]} returns schema, function logic, totals and every row exactly to the starting state"
      [ -z "$FN_NOTE" ] || { log "  note: comments differ in $FN_NOTE (logic identical)"; echo "| Note: only comments differ in $FN_NOTE after rollback | info |" >> "$SUMMARY"; }
    else
      fail "Rollback returns exactly to the starting state"
      [ -z "$FN_CODE" ] || echo "  function logic differs: $FN_CODE"
      [ -z "$OTHER" ] || echo "  schema differs in: $OTHER"
      [ -z "$ROWDIFF" ] || echo "  rows differ in: $ROWDIFF"
      cmp -s "$WORK/biz0.json" "$WORK/biz2.json" || echo "  business totals differ"
    fi
  fi
fi

echo >> "$SUMMARY"
if [ "$FAILS" = 0 ]; then echo "**Rehearsal passed.** Production was only read." >> "$SUMMARY"; log "REHEARSAL PASSED"
else echo "**Rehearsal failed: $FAILS check(s).** Production was only read." >> "$SUMMARY"; log "REHEARSAL FAILED ($FAILS)"; fi
[ -z "${GITHUB_STEP_SUMMARY:-}" ] && cat "$SUMMARY"
exit "$FAILS"
