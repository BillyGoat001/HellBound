-- Hellbound, étape 4 : canal des curseurs et des connectés.
-- À exécuter une seule fois, après etape-3.sql : SQL Editor > New query > coller > Run.
-- Ne touche ni au tableau ni au journal : rien de ce canal n'y est enregistré.

begin;

-- Canal séparé du tableau : ici les membres peuvent aussi envoyer (souris et présence),
-- alors que sur « tableau », seule la base parle.
create policy membres_voient_les_curseurs on realtime.messages for select to authenticated
using ((select realtime.topic()) = 'curseurs' and extension in ('broadcast', 'presence') and (select prive.est_membre()));

create policy membres_envoient_leur_curseur on realtime.messages for insert to authenticated
with check ((select realtime.topic()) = 'curseurs' and extension in ('broadcast', 'presence') and (select prive.est_membre()));

commit;
