# Hellbound : tableau de structure esport

Tableau visuel façon Milanote pour organiser une structure League of Legends : managers, rosters, coachs, try-out.
Seule dépendance : `lib/supabase-2.121.0.js`, copiée dans le projet.
Fichiers : `index.html` (tableau), `synchro.js` (synchronisation, sans affichage ni réseau), `partage.js` (relie le tableau à Supabase, import), `curseurs.js` (curseurs et connectés), `recit.js` (phrases du journal), `journal.js` (panneau du journal), `connexion.js` (Discord).
Deux modes : sur le site, tableau partagé réservé aux membres ; en double-clic (`file://`, constante `LOCAL`), copie locale dans le `localStorage`, sans réseau.
Objectif : en faire un site partagé, modifiable à plusieurs en direct. Le plan validé est dans `docs/PLAN.md`.

## Travailler avec Billy
- Répondre en français. Expliquer le pourquoi des choix.
- En discussion : proposer le plan d'abord, coder après son accord.
- Il utilise GitHub Desktop, pas git en ligne de commande. Mac Apple M4.
- Avancer étape par étape (voir PLAN) et lui faire tester avant de passer à la suivante.

## Règles de l'interface (validées, ne pas casser)
- Thème clair. Ne pas changer le visuel ni les icônes (`ICONS`) sans demande.
- Ordre fixe dans un roster : Top, Jungle, Mid, ADC, Supp, Coach, Assistant (optionnel).
- Le rôle appartient à la ligne, pas au joueur. Le glisser-déposer ne déplace que le nom du joueur.
- Déposer un joueur sur un poste occupé échange les deux joueurs. Pas de remplaçants.
- Un joueur peut être en test dans plusieurs rosters, et plusieurs joueurs sur le même rôle. En try-out, le rôle se choisit en cliquant sur l'icône.
- Un roster et son try-out forment un seul bloc et bougent ensemble.
- Pendant le déplacement, le bloc est libre. Au relâchement, il glisse jusqu'au point de grille le plus proche (`G = 22`, `settle()`).
- Tous les blocs ont la même largeur (`W = 286`).
- À la création d'un bloc, la caméra va dessus.
- Entrée valide un nom et ne crée pas de nouvelle ligne.
- Pas de boutons Annuler, Réorganiser, Exporter, Importer, Vider. Ne pas les remettre.
- Traits : on tire depuis le rond d'un bloc vers un autre. Clic sur un trait pour le supprimer.

## Repères dans index.html
- `state` : `{title, rev, teams[], people[], managers[], notes[], links[]}`
  - `people[]` : `{id, name, role, team, zone: 'main'|'try'|'free', x, y}`
  - `teams[]` : `{id, emoji, name, color[1..3], assist, x, y}`
  - `links[]` : `{id, a, b}` (ids de blocs)
- `clean()` valide et normalise toute donnée entrante. Toujours y passer ce qui vient de l'extérieur.
- `commit(fn, msg)` est le point de passage de la plupart des changements. Exceptions qui appellent `save()` directement : la saisie de texte, la couleur, la fin de déplacement d'un bloc, le titre.
- `render()` ne change que les éléments différents (`accorder()`, `enfants()`), pour garder la saisie et le glisser en cours. Ne jamais vider `#world`. Une classe ajoutée en direct (comme `dragging`) doit figurer dans `VIVANTES`.
- Modifier les objets de `state` sur place, ne pas les remplacer : un déplacement en cours garde le sien.
- `save(delai)` : sur le site, envoie la différence entre `state` et la dernière version confirmée par le serveur.
- Supprimer un roster demande confirmation. Pas de Cmd + Z : cela effacerait le travail des autres.
- Tout texte utilisateur passe par `esc()` avant d'aller dans du HTML.

## Base de données (`supabase/schema.sql`)
- À installer dans l'ordre : `schema.sql`, `etape-3.sql`, puis `etape-4.sql`.
- Après chaque action, la base annonce le changement sur le canal privé `tableau`. Chaque message porte `avant` et `apres` : s'il en manque un, le site recharge tout.
- Canal privé `curseurs` : souris et présence, envoyées par les membres, jamais enregistrées. Ne rien y faire passer qui modifie le tableau. Le rythme ralentit avec le nombre de fenêtres (`rythme()`), pour tenir dans l'offre gratuite.
- Pour tester la connexion : servir le dossier sur `http://localhost:8090` (le port 8000 sert à un autre projet). 
- Après toute modification de `synchro.js` : `node tests/synchro.test.js` (personnes simulées, messages perdus, coupures).
- Le site lit par `charger()` et n'écrit que par `appliquer(changements)` : une transaction, un `groupe` dans le journal. Ne pas ouvrir d'écriture directe.
- `modifier` n'envoie que les champs changés, pour ne pas écraser ceux des autres.
- Les membres s'ajoutent depuis le tableau de bord Supabase, pas depuis le site.
- Installation pas à pas : `docs/GUIDE-SUPABASE.md`. Contrôle sur le vrai projet : `supabase/verifier.sql`.
- Après toute modification du schéma : `supabase/tests/lancer.sh` (PostgreSQL local temporaire, sans réseau).

## Mise en ligne
- GitHub Pages, branche `main`, racine : https://billygoat001.github.io/HellBound/. Chaque push met le site à jour.
- Le site est dans un sous-dossier : toujours des chemins relatifs (`partage.js`, pas `/partage.js`).

## Journal
- Lecture seule : les lignes sont créées par la base. `recit.js` les regroupe (une action = une entrée) et les met en phrases, sans affichage ni réseau. Après modification : `node tests/recit.test.js`.
- L'export CSV du journal est voulu. Il ne concerne que l'historique, pas le tableau.
- Un nouveau champ dans `data` doit avoir sa phrase dans `raconter()`, sinon le journal dit « a fait un changement ».

## Sécurité
- Le dépôt sera public. Aucun pseudo réel, aucun secret, aucune clé secrète (`sb_secret_…` ou `service_role`) dedans.
- Les vraies données restent dans `donnees/` (ignoré par git). `emptyBoard()` donne un tableau vide : ne jamais y remettre de vrais pseudos, l'historique git garde tout.
- La clé publique Supabase (`sb_publishable_…`, qui remplace `anon`, abandonnée début 2027) peut être dans le code. La protection vient des règles RLS.
