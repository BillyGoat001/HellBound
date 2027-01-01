-- Contrôle l'installation de schema.sql, etape-3.sql et etape-4.sql. Lecture seule : ne modifie rien.
-- Chaque ligne doit afficher OK.
with t as (select unnest(array['membres', 'elements', 'journal']) nom)
select controle, case when bon then 'OK' else 'PROBLÈME' end as resultat from (
  select 1 n, 'Les 3 tables sont protégées (RLS)' controle,
    (select count(*) = 3 from pg_class c join t on c.oid = to_regclass('public.' || t.nom) where c.relrowsecurity) bon
  union all select 2, 'Un visiteur ne peut ni lire ni écrire',
    (select not bool_or(has_table_privilege('anon', 'public.' || nom, 'select,insert,update,delete,truncate')) from t)
  union all select 3, 'Un compte connecté ne peut pas écrire directement',
    (select not bool_or(has_table_privilege('authenticated', 'public.' || nom, 'insert,update,delete,truncate')) from t)
  union all select 4, 'Un compte connecté passe par les règles de lecture',
    (select bool_and(has_table_privilege('authenticated', 'public.' || nom, 'select')) from t)
  union all select 5, 'Modification réservée aux comptes connectés',
    has_function_privilege('authenticated', 'public.appliquer(jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.appliquer(jsonb)', 'execute')
  union all select 6, 'Le journal est automatique',
    exists (select 1 from pg_trigger where tgrelid = 'public.elements'::regclass and tgname = 'journaliser' and tgenabled = 'O')
  union all select 7, 'Le titre du tableau existe', exists (select 1 from public.elements where id = 'board')
  union all select 8, 'Il y a au moins un admin', exists (select 1 from public.membres where role = 'admin')
  union all select 9, 'Le tableau partagé se charge (étape 3)',
    coalesce(has_function_privilege('authenticated', to_regprocedure('public.charger()'), 'execute')
      and not has_function_privilege('anon', to_regprocedure('public.charger()'), 'execute'), false)
  union all select 10, 'Le temps réel est réservé aux membres (étape 3)',
    (select count(*) > 0 and bool_and(roles = '{authenticated}' and coalesce(qual, with_check) like '%est_membre%')
     from pg_policies where schemaname = 'realtime' and tablename = 'messages')
  union all select 11, 'Seuls les curseurs s''envoient depuis le site (étape 4)',
    (select count(*) = 1 and bool_and(cmd = 'INSERT' and with_check like '%''curseurs''%')
     from pg_policies where schemaname = 'realtime' and tablename = 'messages' and cmd <> 'SELECT')
) c order by n;
