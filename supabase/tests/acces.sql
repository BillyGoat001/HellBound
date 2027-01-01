-- Vérifie les droits et les règles de schema.sql. Une erreur arrête le script.
\set QUIET on
\pset tuples_only on
insert into public.membres values
  ('100000000000000001', 'Admin',   '#3b6fe0', 'admin'),
  ('100000000000000002', 'Editeur', '#1f9d63', 'editeur');
insert into auth.identities values
  ('100000000000000001', 'discord', '00000000-0000-0000-0000-000000000001'),
  ('100000000000000002', 'discord', '00000000-0000-0000-0000-000000000002'),
  ('100000000000000003', 'discord', '00000000-0000-0000-0000-000000000003'),
  -- même identifiant que l'admin, mais venu d'un autre fournisseur
  ('100000000000000001', 'email',   '00000000-0000-0000-0000-000000000004');

-- Exécute une requête en tant que quelqu'un, comme le ferait un appel direct à l'API.
-- Renvoie la première valeur, ou le code d'erreur.
create function essai(qui text, requete text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', case when qui = 'anon' then '' else
    json_build_object('sub', '00000000-0000-0000-0000-00000000000' || qui,
      'user_metadata', json_build_object('provider_id', '100000000000000001', 'role', 'admin'))::text end, true);
  execute 'set local role ' || case when qui = 'anon' then 'anon' else 'authenticated' end;
  execute requete into r;
  reset role;
  return coalesce(r, 'vide');
exception when others then
  return sqlstate;
end $$;

create function verifie(quoi text, obtenu text, attendu text) returns text language plpgsql as $$
begin
  if obtenu is distinct from attendu then raise exception 'ÉCHEC : % (obtenu %, attendu %)', quoi, obtenu, attendu; end if;
  return 'ok  ' || quoi;
end $$;
create function agir(qui text, c text) returns text language sql as $$
  select case when r like '{%' then 'fait' else r end
  from essai(qui, format('select public.appliquer(%L::jsonb)', c)) r $$;
create function val(i text, k text) returns text language sql as $$ select data ->> k from public.elements where id = i $$;

\echo '--- Visiteur non connecté'
select verifie('anon ne lit pas ' || t, essai('anon', 'select count(*) from public.' || t), '42501') from unnest(array['membres','elements','journal']) t;
select verifie('anon ne peut pas appeler appliquer', agir('anon', '[{"op":"supprimer","id":"x"}]'), '42501');
select verifie('anon ne peut pas appeler mon_profil', essai('anon', 'select count(*) from public.mon_profil()'), '42501');

\echo '--- Connecté mais non autorisé (3), ou faux admin (4)'
select verifie(q || ' ne voit rien dans ' || t, essai(q, 'select count(*) from public.' || t), '0') from unnest(array['membres','elements','journal']) t, unnest(array['3','4']) q;
select verifie(q || ' ne modifie rien', agir(q, '[{"op":"modifier","id":"board","champs":{"title":"pirate"}}]'), '42501') from unnest(array['3','4']) q;
select verifie(q || ' n''a pas de profil', essai(q, 'select count(*) from public.mon_profil()'), '0') from unnest(array['3','4']) q;

\echo '--- Membres : lecture oui, écriture directe non'
select verifie('l''éditeur lit les membres', essai('2', 'select count(*) from public.membres'), '2');
select verifie('mon_profil renvoie le bon membre', essai('2', 'select pseudo from public.mon_profil()'), 'Editeur');
select verifie(q || ' refusé : ' || r, essai(q, r), '42501') from unnest(array['1','2']) q, unnest(array[
  'insert into public.journal (action,element,type,groupe) values (''creation'',''x'',''note'',gen_random_uuid())',
  'update public.journal set qui_pseudo = ''x''', 'delete from public.journal', 'truncate public.journal',
  'update public.membres set role = ''admin''', 'delete from public.membres',
  'insert into public.membres values (''100000000000000003'',''x'')',
  'update public.elements set version = 9', 'delete from public.elements',
  'insert into public.elements values (''x'',''note'',''{"text":"","x":0,"y":0}'')',
  'select * from prive.moi()', 'select * from auth.identities']) r;

\echo '--- Chargement et canal privé'
select verifie('anon ne peut pas charger', essai('anon', 'select public.charger()'), '42501');
select verifie(q || ' charge un tableau vide', essai(q, 'select jsonb_array_length(public.charger() -> ''elements'')'), '0') from unnest(array['3','4']) q;
select verifie('un membre charge le titre', essai('2', 'select public.charger() #>> ''{elements,0,id}'''), 'board');
select realtime.send('{}', 'changement', 'tableau');
select set_config('realtime.topic', 'tableau', false);
select verifie('membre : écoute le tableau', essai('2', 'select count(*) from realtime.messages'), '1');
select verifie(q || ' n''écoute pas', essai(q, 'select count(*) from realtime.messages'), '0') from unnest(array['anon','3','4']) q;
select verifie('un membre ne peut pas envoyer de faux message', essai('1', 'insert into realtime.messages (topic) values (''tableau'')'), '42501');
select set_config('realtime.topic', 'autre', false);
select verifie('un autre canal reste fermé', essai('2', 'select count(*) from realtime.messages'), '0');
truncate realtime.messages;
select set_config('realtime.topic', 'curseurs', false);
select verifie('un membre envoie son ' || e, essai('2', format('insert into realtime.messages (topic, extension) values (''curseurs'', %L) returning topic', e)), 'curseurs') from unnest(array['broadcast','presence']) e;
select verifie(q || ' n''envoie pas de curseur', essai(q, 'insert into realtime.messages (topic) values (''curseurs'')'), '42501') from unnest(array['anon','3','4']) q;
select verifie(q || ' ne voit pas les curseurs', essai(q, 'select count(*) from realtime.messages'), '0') from unnest(array['anon','3','4']) q;
truncate realtime.messages;

\echo '--- Tableau'
select verifie('créer rosters, joueurs, manager, traits', agir('2', '[
  {"op":"creer","id":"t1","type":"team","data":{"emoji":"","name":"A","color":["#112233"],"assist":false,"x":0,"y":0}},
  {"op":"creer","id":"t2","type":"team","data":{"emoji":"","name":"B","color":["#112233"],"assist":false,"x":330,"y":0}},
  {"op":"creer","id":"p1","type":"person","data":{"name":"J1","role":"top","team":"t1","zone":"main","x":0,"y":0}},
  {"op":"creer","id":"p2","type":"person","data":{"name":"J2","role":"mid","team":"t2","zone":"main","x":0,"y":0}},
  {"op":"creer","id":"p3","type":"person","data":{"name":"J3","role":"","team":"t2","zone":"try","x":0,"y":0}},
  {"op":"creer","id":"p4","type":"person","data":{"name":"J4","role":"","team":"t2","zone":"try","x":0,"y":0}},
  {"op":"creer","id":"m1","type":"manager","data":{"name":"M","job":"Manager","color":["#112233"],"x":0,"y":0}},
  {"op":"creer","id":"l1","type":"link","data":{"a":"m1","b":"t1"}},
  {"op":"creer","id":"l2","type":"link","data":{"a":"m1","b":"t2"}}]'), 'fait');
select verifie('un seul groupe, bon auteur', (select count(distinct groupe) || qui_pseudo from public.journal where qui is not null group by qui_pseudo), '1Editeur');
select verifie('le message décrit l''action', (select (payload ->> 'apres')::int - (payload ->> 'avant')::int || '/' || jsonb_array_length(payload -> 'elements') || '/' || (payload #>> '{elements,2,id}') || '/' || private from realtime.messages), '9/9/p1/true');
select verifie('poste déjà pris refusé', agir('2', '[{"op":"modifier","id":"p3","champs":{"zone":"main","role":"mid"}}]'), '23P01');
select verifie('échange de deux joueurs', agir('1', '[
  {"op":"modifier","id":"p1","champs":{"team":"t2","role":"mid"}},{"op":"modifier","id":"p2","champs":{"team":"t1","role":"top"}}]'), 'fait');
select verifie('les places sont échangées', val('p1','team') || val('p1','role') || val('p2','team') || val('p2','role'), 't2midt1top');
select verifie('champs différents : rien d''écrasé', agir('1', '[{"op":"modifier","id":"t1","champs":{"name":"Nouveau"}}]') || agir('2', '[{"op":"modifier","id":"t1","champs":{"x":22}}]') || val('t1','name') || val('t1','x'), 'faitfaitNouveau22');
create temp table avant as select count(*) n from public.journal;
select verifie('sans changement : journal intact', agir('2', '[{"op":"modifier","id":"t1","champs":{"x":22}}]') || ((select count(*) from public.journal) - (select n from avant)), 'fait0');
select verifie('une erreur annule tout', agir('2', '[{"op":"modifier","id":"t1","champs":{"name":"non"}},{"op":"modifier","id":"absent","champs":{"x":1}}]') || val('t1','name'), 'P0002Nouveau');
select verifie('roster inexistant refusé', agir('2', '[{"op":"modifier","id":"p3","champs":{"team":"fantome"}}]'), '23503');
select verifie('donnée refusée : ' || c, agir('2', format('[{"op":"modifier","id":"t1","champs":%s}]', c)), '23514') from unnest(array[
  '{"pirate":1}', '{"x":"1"}', '{"x":1e9}', '{"color":["red"]}', '{"color":[]}', '{"color":[null]}', '{"name":null}', '{"assist":"oui"}']) c;
select verifie('zone sans roster refusée', agir('2', '[{"op":"modifier","id":"p3","champs":{"team":""}}]'), '23514');
select verifie('rôle inconnu refusé', agir('2', '[{"op":"modifier","id":"p3","champs":{"role":"roi"}}]'), '23514');
select verifie('format refusé : ' || coalesce(c, 'null'), agir('2', c), '22023') from unnest(array['{}', '[]', '[{"op":"creer"}]', '[{"id":"t1","op":"zut"}]', '[{"id":"t1"}]', '[{"op":"supprimer","id":"board"}]', '[{"op":"modifier","id":"t1"}]', null]) c;
select verifie('supprimer un roster', agir('1', '[{"op":"supprimer","id":"t2"}]'), 'fait');
select verifie('le message annonce les 5 suppressions', (select count(*)::text from (select * from realtime.messages order by id desc limit 1) m, jsonb_array_elements(payload -> 'elements') e where e ->> 'data' is null), '5');
select verifie('les messages se suivent sans trou', (select count(*)::text from (select (payload ->> 'avant')::int a, lag((payload ->> 'apres')::int) over (order by id) b from realtime.messages) x where a <> b), '0');
select verifie('charger donne le bon numéro', essai('1', 'select public.charger() ->> ''rev'''), (select max(id)::text from public.journal));
select verifie('ses joueurs et son trait partent avec', (select string_agg(id, ',' order by id) from public.elements), 'board,l1,m1,p2,t1');
select verifie('le journal garde tout, en un groupe', (select count(*) || '/' || count(distinct groupe) || '/' || count(avant) from public.journal where action = 'suppression'), '5/1/5');
delete from public.membres where pseudo = 'Editeur';
select verifie('membre retiré : accès coupé aussitôt', essai('2', 'select count(*) from public.elements'), '0');
select verifie('et le journal garde son pseudo', (select (count(*) > 0)::text from public.journal where qui_pseudo = 'Editeur'), 'true');

-- pour l'essai simultané de lancer.sh
insert into public.elements (id, type, data) values ('p9', 'person', '{"name":"J9","role":"mid","team":"t1","zone":"main","x":0,"y":0}');
