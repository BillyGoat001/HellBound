-- Hellbound : base, droits d'accès et journal.
-- À exécuter une seule fois dans Supabase : SQL Editor > New query > coller > Run.
-- Tout est dans une transaction : en cas d'erreur, rien n'est créé.
--
-- Principe : la clé du site est publique, donc la base ne fait confiance à personne.
--   * non membre       : ne lit rien, n'écrit rien ;
--   * membre           : lit tout, modifie le tableau uniquement par appliquer() ;
--   * membres, journal : aucune écriture possible depuis le site, même pour un admin.
--     Les membres s'ajoutent depuis le tableau de bord Supabase (voir en bas).

begin;

-- Schéma non exposé par l'API : il contient les fonctions internes.
create schema prive;
revoke all on schema prive from public;
grant usage on schema prive to authenticated;


-- ---------- Tables ----------

create table public.membres (
  discord_id text primary key check (discord_id ~ '^[0-9]{17,20}$'),
  pseudo     text not null check (length(btrim(pseudo)) between 1 and 40),
  couleur    text not null default '#3b6fe0' check (couleur ~* '^#[0-9a-f]{6}$'),
  role       text not null default 'editeur' check (role in ('admin', 'editeur'))
);

-- Vérifie la forme des données, comme clean() dans le site. Ici on refuse, on ne corrige pas.
create function prive.donnees_valides(type text, d jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  champs text[];
  textes text[];
  k text;
begin
  if d is null or jsonb_typeof(d) <> 'object' or length(d::text) > 20000 then return false; end if;

  case type
    when 'team'    then champs := '{emoji,name,color,assist,x,y}';  textes := '{emoji,name}';
    when 'person'  then champs := '{name,role,team,zone,x,y}';      textes := '{name,role,team,zone}';
    when 'manager' then champs := '{name,job,color,x,y}';           textes := '{name,job}';
    when 'note'    then champs := '{text,x,y}';                     textes := '{text}';
    when 'link'    then champs := '{a,b}';                          textes := '{a,b}';
    when 'board'   then champs := '{title}';                        textes := '{title}';
    else return false;
  end case;

  -- exactement les champs attendus, ni plus ni moins
  if not d ?& champs or (select count(*) from jsonb_object_keys(d)) <> cardinality(champs) then return false; end if;

  foreach k in array textes loop
    if jsonb_typeof(d -> k) <> 'string' then return false; end if;
    if k <> 'text' and length(d ->> k) > 200 then return false; end if;
  end loop;

  if 'x' = any (champs) then
    foreach k in array array['x', 'y'] loop
      if jsonb_typeof(d -> k) <> 'number' then return false; end if;
      if abs((d ->> k)::numeric) > 1000000 then return false; end if;
    end loop;
  end if;

  if 'color' = any (champs) then
    if jsonb_typeof(d -> 'color') <> 'array' then return false; end if;
    if jsonb_array_length(d -> 'color') not between 1 and 3 then return false; end if;
    if exists (select 1 from jsonb_array_elements(d -> 'color') c
               where jsonb_typeof(c) <> 'string' or (c #>> '{}') !~* '^#[0-9a-f]{6}$') then return false; end if;
  end if;

  if type = 'team' then return jsonb_typeof(d -> 'assist') = 'boolean'; end if;
  if type = 'link' then return d ->> 'a' <> d ->> 'b'; end if;
  if type = 'person' then
    if d ->> 'role' not in ('', 'top', 'jgl', 'mid', 'adc', 'sup', 'coach', 'assist') then return false; end if;
    return case d ->> 'zone'
      when 'main' then d ->> 'team' <> '' and d ->> 'role' <> ''
      when 'try'  then d ->> 'team' <> ''
      when 'free' then d ->> 'team' = ''
      else false end;
  end if;
  return true;
end $$;

-- Une ligne par élément : deux personnes sur deux blocs différents ne s'écrasent pas.
create table public.elements (
  id           text primary key check (id ~ '^[A-Za-z0-9_-]{1,40}$'),
  type         text not null,
  data         jsonb not null,
  version      integer not null default 1,
  modifie_par  text,                                -- identifiant Discord
  modifie_le   timestamptz not null default now(),
  constraint donnees_valides check (prive.donnees_valides(type, data)),
  constraint titre_unique check ((type = 'board') = (id = 'board')),
  -- Un seul joueur par poste. « deferrable » : pendant un échange, deux joueurs
  -- occupent un instant le même poste ; on ne contrôle donc qu'à la fin.
  constraint un_joueur_par_poste exclude using btree
    ((data ->> 'team') with =, (data ->> 'role') with =)
    where (type = 'person' and data ->> 'zone' = 'main')
    deferrable initially immediate
);

-- Le pseudo est recopié : le journal reste lisible si un membre est retiré.
create table public.journal (
  id         bigint generated always as identity primary key,
  quand      timestamptz not null default now(),
  qui        text,                                  -- identifiant Discord ; vide = tableau de bord Supabase
  qui_pseudo text,
  action     text not null check (action in ('creation', 'modification', 'suppression')),
  element    text not null,
  type       text not null,
  avant      jsonb,
  apres      jsonb,
  groupe     uuid not null                          -- même valeur pour tout ce qu'une action a changé
);
create index journal_element on public.journal (element, id desc);


-- ---------- Qui est connecté ? ----------

-- L'identifiant vient de auth.identities, rempli par Discord à la connexion.
-- Jamais de user_metadata : l'utilisateur peut le modifier lui-même.
-- La table membres est relue à chaque requête : retirer quelqu'un coupe son accès aussitôt.
create function prive.moi() returns setof public.membres
language sql stable security definer set search_path = '' as $$
  select m.* from public.membres m
  join auth.identities i on i.provider = 'discord' and i.provider_id = m.discord_id
  where i.user_id = (select auth.uid())
  order by m.discord_id limit 1
$$;

create function prive.est_membre() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from prive.moi())
$$;

-- Pour le site : mon profil, ou aucune ligne si je ne suis pas autorisé.
create function public.mon_profil() returns setof public.membres
language sql stable security definer set search_path = '' as $$
  select * from prive.moi()
$$;


-- ---------- Journal automatique ----------

-- Un déclencheur, et non le site : personne ne peut modifier sans laisser de trace,
-- ni choisir l'auteur ou l'heure.
create function prive.journaliser() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  m public.membres;
  g uuid := nullif(current_setting('hellbound.groupe', true), '')::uuid;
begin
  select * into m from prive.moi();
  insert into public.journal (qui, qui_pseudo, action, element, type, avant, apres, groupe)
  values (
    m.discord_id, m.pseudo,
    case tg_op when 'INSERT' then 'creation' when 'UPDATE' then 'modification' else 'suppression' end,
    case when tg_op = 'DELETE' then old.id else new.id end,
    case when tg_op = 'DELETE' then old.type else new.type end,
    case when tg_op <> 'INSERT' then old.data end,
    case when tg_op <> 'DELETE' then new.data end,
    coalesce(g, gen_random_uuid())
  );
  return null;
end $$;

create trigger journaliser after insert or update or delete on public.elements
for each row execute function prive.journaliser();


-- ---------- Seule porte d'entrée pour modifier le tableau ----------

-- changements : liste traitée en une transaction, tout passe ou rien ne passe.
--   {"op":"creer",     "id":"…", "type":"person", "data":{…}}
--   {"op":"modifier",  "id":"…", "champs":{"name":"…"}}   seuls les champs cités changent
--   {"op":"supprimer", "id":"…"}                          un roster part avec ses joueurs
-- Renvoie le groupe du journal.
create function public.appliquer(changements jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  m public.membres;
  g uuid := gen_random_uuid();
  c jsonb;
  cible text;
begin
  select * into m from prive.moi();
  if m.discord_id is null then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if changements is null or jsonb_typeof(changements) <> 'array' then
    raise exception 'Format invalide' using errcode = '22023';
  end if;
  if jsonb_array_length(changements) not between 1 and 1000 then
    raise exception 'Entre 1 et 1000 changements par appel' using errcode = '22023';
  end if;

  -- Une écriture à la fois. À 20 personnes l'attente est imperceptible, et cela évite
  -- les blocages croisés ainsi qu'un joueur ajouté à un roster en cours de suppression.
  perform pg_advisory_xact_lock(hashtext('hellbound.elements'));
  perform set_config('hellbound.groupe', g::text, true);
  set constraints public.un_joueur_par_poste deferred;

  for c in select value from jsonb_array_elements(changements) loop
    cible := c ->> 'id';
    if cible is null then raise exception 'Identifiant manquant' using errcode = '22023'; end if;

    case c ->> 'op'
      when 'creer' then
        insert into public.elements (id, type, data, modifie_par)
        values (cible, c ->> 'type', c -> 'data', m.discord_id);

      when 'modifier' then
        if jsonb_typeof(c -> 'champs') is distinct from 'object' then
          raise exception 'Champs manquants' using errcode = '22023';
        end if;
        perform 1 from public.elements where id = cible;
        if not found then
          raise exception 'Élément déjà supprimé : %', cible using errcode = 'P0002';
        end if;
        -- sans changement réel, rien n'est écrit : pas de ligne inutile dans le journal
        update public.elements
           set data = data || (c -> 'champs'), version = version + 1, modifie_par = m.discord_id, modifie_le = now()
         where id = cible and data is distinct from data || (c -> 'champs');

      when 'supprimer' then
        if cible = 'board' then raise exception 'Le titre ne se supprime pas' using errcode = '22023'; end if;
        delete from public.elements where type = 'person' and data ->> 'team' = cible;
        delete from public.elements where id = cible;

      else raise exception 'Opération inconnue' using errcode = '22023';
    end case;
  end loop;

  set constraints public.un_joueur_par_poste immediate;

  if exists (select 1 from public.elements p where p.type = 'person' and p.data ->> 'team' <> ''
             and not exists (select 1 from public.elements t where t.type = 'team' and t.id = p.data ->> 'team')) then
    raise exception 'Ce roster n''existe plus' using errcode = '23503';
  end if;

  -- Comme tidy() dans le site : un trait disparaît si l'un de ses deux blocs n'existe plus.
  delete from public.elements l where l.type = 'link' and 2 > (
    select count(*) from public.elements b
    where b.id in (l.data ->> 'a', l.data ->> 'b')
      and (b.type in ('team', 'manager', 'note') or (b.type = 'person' and b.data ->> 'zone' = 'free')));

  return g;
end $$;


-- ---------- Droits ----------

-- On retire tout, puis on donne le strict nécessaire. C'est explicite, car selon la date
-- de création du projet, Supabase accorde ou non des droits par défaut.
revoke all on public.membres, public.elements, public.journal from public, anon, authenticated;
revoke all on all functions in schema prive from public, anon, authenticated;
revoke all on function public.mon_profil(), public.appliquer(jsonb) from public, anon, authenticated;

grant select on public.membres, public.elements, public.journal to authenticated;
grant execute on function prive.est_membre() to authenticated;
grant execute on function public.mon_profil(), public.appliquer(jsonb) to authenticated;

alter table public.membres  enable row level security;
alter table public.elements enable row level security;
alter table public.journal  enable row level security;

-- Lecture pour les membres. Aucune règle d'écriture : elle est donc refusée.
create policy lecture_membres on public.membres  for select to authenticated using ((select prive.est_membre()));
create policy lecture_membres on public.elements for select to authenticated using ((select prive.est_membre()));
create policy lecture_membres on public.journal  for select to authenticated using ((select prive.est_membre()));

insert into public.elements (id, type, data) values ('board', 'board', '{"title":"Hellbound — Structure esport"}');

commit;

-- ---------- Ajouter un membre ----------
-- À lancer à part dans le SQL Editor, avec le vrai identifiant Discord (un nombre de 17 à 20 chiffres).
-- Ne pas enregistrer de vrais identifiants dans ce fichier : le dépôt est public.
--
--   insert into public.membres (discord_id, pseudo, couleur, role)
--   values ('000000000000000000', 'Pseudo', '#3b6fe0', 'admin');
