# Plan : Hellbound à plusieurs

## Décisions
- Hébergement : GitHub Pages (dépôt public). Données, connexion et temps réel : Supabase, offre gratuite.
- Connexion avec Discord.
- Seules les personnes autorisées voient et modifient. Billy est admin.
- 20 personnes au maximum.
- Un seul tableau partagé.
- Pas de fonction Annuler. Retirer aussi le raccourci Ctrl/Cmd + Z et `history` : ils restaurent tout l'état et effaceraient le travail des autres.
- Proposition à confirmer avec Billy : demander confirmation avant de supprimer un roster, puisqu'on ne peut plus annuler.

## Étape 1 : préparer le code
- Sortir de `index.html` les données de `demo()` et `addNewTeams()`. Tableau vide par défaut.
- Les vraies données viennent de `donnees/structure-esport.json` (ignoré par git).
- Ensuite seulement : premier commit.

Fini quand : une recherche des pseudos dans les fichiers suivis par git ne trouve rien.

## Étape 2 : base et connexion
Tables proposées :
- `membres` : identifiant Discord, pseudo affiché, couleur, `role` (`admin` ou `editeur`).
- `elements` : `id`, `type` (team, person, manager, note, link, board), `data` jsonb, `version`, `modifie_par`, `modifie_le`. Une ligne par élément, pas un gros JSON : deux personnes qui touchent deux blocs différents ne s'écrasent pas.
- `journal` : `id`, `quand`, `qui`, `action`, `element`, `avant` jsonb, `apres` jsonb, `groupe`.

Règles :
- RLS sur toutes les tables. Non membre : aucun accès, lecture comprise.
- Autoriser par identifiant Discord fourni par le fournisseur d'identité, jamais par pseudo ni par `user_metadata`, que l'utilisateur peut modifier.
- `journal` : lecture pour les membres, aucune écriture, modification ou suppression depuis le site. Les lignes sont créées par un déclencheur, avec l'auteur pris dans `auth.uid()` et l'heure du serveur.
- Contrainte d'unicité : un seul joueur par couple roster + poste.
- Une action qui touche plusieurs éléments (échange, suppression d'un roster) passe par une fonction SQL en une transaction, avec un même `groupe` dans le journal.

Fini quand : un compte non autorisé ne lit rien, même en appelant l'API à la main, et un éditeur ne peut pas toucher au journal.

## Étape 3 : synchronisation
- Remplacer `save()` par l'envoi des seuls éléments modifiés (comparaison avant / après).
- Appliquer les changements reçus bloc par bloc, sans `render()` complet.
- Ne pas écraser le champ en cours de saisie ni le bloc en cours de déplacement chez l'utilisateur.
- Écrire la position au relâchement, pas pendant le mouvement. Texte : regrouper les frappes.
- Conflit sur le même champ : le dernier qui écrit gagne, et le journal garde l'ancienne valeur.
- Reconnexion : recharger l'état complet. Afficher clairement l'état hors ligne et bloquer l'édition.
- Import initial du JSON par l'admin, une seule fois.

Fini quand : deux navigateurs restent identiques après des actions simultanées et une coupure réseau.

## Étape 4 : curseurs et présence
- Canal privé, réservé aux membres. Coordonnées dans le repère du tableau (`toWorld`), pas de l'écran.
- Pseudo et couleur à côté du curseur. Liste des connectés en haut, dans la barre du titre.

Budget, limites de l'offre gratuite relevées le 01/01/2027 :
- 2 millions de messages par mois, 200 connexions, 100 messages par seconde, 20 messages de présence par seconde.
- Un envoi Broadcast compte 1 + 1 par personne qui le reçoit. À 20 connectés, un envoi = 20 messages.
- À 4 envois par seconde : 20 connectés = 80 messages/s pour UN curseur qui bouge, soit environ 7 h de mouvement cumulé par mois. À 5 connectés : environ 28 h.
- Vérifier si la limite de 100 messages/s compte aussi les réceptions. Si oui, deux curseurs à 4 envois/s la dépassent à 20 connectés.

Donc :
- Ralentir quand le nombre de connectés augmente, et lisser le mouvement à l'affichage.
- N'envoyer que si la souris a bougé. Arrêter si l'onglet est caché ou si personne d'autre n'est connecté.
- Ne pas utiliser la présence pour les positions.
- Isoler l'envoi des curseurs dans un petit module, pour pouvoir changer de service si le quota ne suffit pas.

Choix retenu : un envoi toutes les 250 ms jusqu'à 5 fenêtres, puis 50 ms de plus par fenêtre. Un curseur qui bouge coûte donc au plus 20 messages/s, soit environ 28 h de mouvement cumulé par mois quel que soit le nombre de connectés.

Sources : https://supabase.com/docs/guides/realtime/limits et https://supabase.com/docs/guides/platform/manage-your-usage/realtime-messages

## Étape 5 : journal
- Panneau latéral : « 01/01 17:42, Billy a déplacé Joueur1 de Phoenix (Top) vers Cerbère (Mid) ».
- Filtres par personne, par roster, par date. Export CSV (neutraliser les cellules qui commencent par = + - @).
- Regrouper les frappes d'un même champ en une seule ligne.
- Une suppression garde la valeur `avant` complète, pour pouvoir la refaire à la main.

## Étape 6 : mise en ligne
- Guide pas à pas pour Billy : projet Supabase, application Discord, adresse de retour, script SQL, publication avec GitHub Desktop, activation de Pages.
- Le secret Discord va dans Supabase, jamais dans le dépôt.
- Mise en veille : un projet gratuit peu actif pendant une semaine est mis en pause. Il se relance depuis le tableau de bord.
- Test final à plusieurs avec de vrais comptes.
