-- Hellbound, étape 3 : chargement du tableau et temps réel.
-- À exécuter une seule fois, après schema.sql : SQL Editor > New query > coller > Run.
-- Tout est dans une transaction : en cas d'erreur, rien ne change.

begin;

-- Ordre de création : tout le monde voit les joueurs en test dans le même ordre.
alter table public.elements add column ordre bigint generated always as identity;

-- Tout le tableau, avec le numéro de la dernière ligne du journal (« rev »).
-- Une seule requête, donc une image cohérente. Les règles de lecture s'appliquent :
-- un non membre reçoit une liste vide.
create function public.charger() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'rev', (select coalesce(max(id), 0) from public.journal),
    'elements', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'type', type, 'data', data, 'ordre', ordre) order by ordre), '[]')
                 from public.elements))
$$;

-- Même rôle qu'avant, mais renvoie ce qui a changé et l'annonce aux membres connectés :
--   {"avant": rev de départ, "apres": rev d'arrivée, "elements": [{id,type,data,ordre}, {id,"data":null}…]}
-- Le site compare « avant » à son propre numéro : s'il a manqué un message, il recharge tout.
drop function public.appliquer(jsonb);
create function public.appliquer(changements jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m public.membres;
  g uuid := gen_random_uuid();
  c jsonb;
  cible text;
  depart bigint;
  message jsonb;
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
  select coalesce(max(id), 0) into depart from public.journal;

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

  select jsonb_build_object(
    'avant', depart,
    'apres', (select coalesce(max(id), 0) from public.journal),
    'elements', (select coalesce(jsonb_agg(jsonb_build_object('id', j.element, 'type', e.type, 'data', e.data, 'ordre', e.ordre) order by e.ordre), '[]')
                 from (select distinct element from public.journal where groupe = g) j
                 left join public.elements e on e.id = j.element))
  into message;

  -- Annonce sur un canal privé. Un message trop gros (import) ne dit que « recharge ».
  if jsonb_array_length(message -> 'elements') > 0 then
    perform realtime.send(
      case when length(message::text) < 100000 then message else message - 'elements' end,
      'changement', 'tableau', true);
  end if;
  return message;
end $$;

revoke all on function public.charger(), public.appliquer(jsonb) from public, anon, authenticated;
grant execute on function public.charger(), public.appliquer(jsonb) to authenticated;

-- Seuls les membres peuvent écouter ce canal. Aucune règle d'envoi : seule la base y parle.
create policy membres_ecoutent_le_tableau on realtime.messages for select to authenticated
using ((select realtime.topic()) = 'tableau' and extension = 'broadcast' and (select prive.est_membre()));

commit;
