#!/bin/bash
# Teste schema.sql et les étapes suivantes sur un PostgreSQL temporaire, effacé à la fin. Aucun accès réseau.
set -euo pipefail
cd "$(dirname "$0")"
export LC_ALL=en_US.UTF-8 # sans cela, PostgreSQL ne démarre pas sur macOS
T=$(mktemp -d /tmp/hb.XXXXXX)
trap 'pg_ctl -D "$T/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$T"' EXIT
initdb -D "$T/db" -U postgres -A trust -E UTF8 --locale=C >/dev/null
pg_ctl -D "$T/db" -o "-c listen_addresses='' -k $T" -l "$T/log" -w start >/dev/null || { cat "$T/log"; exit 1; }
export PGHOST="$T" PGUSER=postgres PGDATABASE=postgres
run() { psql -X -v ON_ERROR_STOP=1 "$@"; }
run -q -f simulation_supabase.sql
run -q -f ../schema.sql
run -q -f ../etape-3.sql
run -q -f ../etape-4.sql
run -f acces.sql | grep -v '^$'

echo '--- Échanges simultanés, dans des ordres opposés'
for s in "p2 p9" "p9 p2"; do set -- $s
  cat > "$T/$1.sql" <<SQL
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001"}', false);
\\set i random(0, 1)
select public.appliquer(jsonb_build_array(
  jsonb_build_object('op','modifier','id','$1','champs',jsonb_build_object('role', case when (:i = 0) = ('$1' < '$2') then 'top' else 'mid' end)),
  jsonb_build_object('op','modifier','id','$2','champs',jsonb_build_object('role', case when (:i = 0) = ('$1' < '$2') then 'mid' else 'top' end))));
SQL
done
pgbench -n -c 10 -t 50 -f "$T/p2.sql" -f "$T/p9.sql" > "$T/bench" 2>&1 || { cat "$T/bench"; exit 1; }
grep -q 'processed: 500/500' "$T/bench" && echo ' ok  500 échanges à 10 connexions, sans erreur'
test "$(run -Atc "select count(distinct data->>'role') from public.elements where id in ('p2','p9')")" = 2 && echo ' ok  chaque poste a toujours un seul joueur'
echo '--- Phrases du journal'
run -At -c 'select json_agg(j order by id) from public.journal j' > "$T/journal.json"
node ../../tests/recit-base.test.js "$T/journal.json"
echo '--- verifier.sql'
run -At -f ../verifier.sql | tee "$T/verif"
test "$(grep -c '|OK$' "$T/verif")" = 11
# et il doit savoir repérer un problème
run -q -c 'grant delete on public.journal to authenticated'
run -At -f ../verifier.sql | grep -q 'directement|PROBLÈME' && echo ' ok  un droit de trop est repéré'
echo 'TOUT EST BON'
