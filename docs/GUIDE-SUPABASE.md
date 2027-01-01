# Guide : installer la base et la connexion Discord

Compte environ 30 minutes. Les noms des boutons sont en anglais, comme à l'écran. Ils peuvent changer un peu avec le temps.

## À ne jamais partager
| Quoi | Où le mettre |
|---|---|
| Mot de passe de la base | Ton gestionnaire de mots de passe |
| **Client Secret** Discord | Uniquement dans Supabase (partie 4) |
| Clé `sb_secret_…` ou `service_role` | Nulle part : on ne s'en sert pas |

Ne les mets ni dans le dépôt, ni dans une discussion, ni sur une capture d'écran.
L'adresse du projet et la clé `sb_publishable_…` sont publiques : tu peux les partager.

## 1. Créer le projet Supabase
1. Va sur https://supabase.com/dashboard et crée un compte.
2. Crée une organisation avec l'offre **Free**, puis clique sur **New project**.
3. Remplis :
   - **Name** : `hellbound`
   - **Database Password** : génère-le et garde-le dans ton gestionnaire de mots de passe. Le site n'en a pas besoin.
   - **Region** : `West EU (Paris)`. Plus c'est proche des joueurs, plus c'est rapide. Ce choix est difficile à changer ensuite.
   - Options de sécurité : laisse la **Data API activée**, car le site l'utilise. Laisse **Automatically expose new tables** décoché : le script donne lui-même les droits nécessaires.
4. Valide et attends que le projet soit prêt.

## 2. Installer la base
1. Dans le menu de gauche, ouvre **SQL Editor** et crée une nouvelle requête.
2. Copie **tout** le contenu de `supabase/schema.sql`, colle-le et clique sur **Run**.
3. Supabase peut avertir que le script contient des opérations destructrices. C'est normal ici : il retire des droits et définit une fonction de suppression. Confirme.
4. Tu dois voir un message de succès.

En cas d'erreur, rien n'a été créé : envoie-moi le message. Si tu lis `schema "prive" already exists`, le script était déjà installé : passe à la suite.

## 3. Créer l'application Discord
1. Dans Supabase : **Authentication** > **Sign In / Providers** > **Discord**. Copie la **Callback URL**. Elle ressemble à `https://xxxx.supabase.co/auth/v1/callback`.
2. Va sur https://discord.com/developers, connecte-toi et clique sur **New Application**. Nom : `Hellbound`. C'est ce nom que les membres verront en se connectant.
3. Dans le menu **OAuth2**, sous **Redirects**, clique sur **Add Redirect**, colle la Callback URL, puis **Save Changes**.
4. Garde cette page ouverte : il te faut le **Client ID** et le **Client Secret**.

Pas besoin de créer un bot ni d'ajouter l'application à un serveur.

## 4. Relier Discord à Supabase
1. Reviens dans Supabase, sur **Discord** : active-le, colle le **Client ID** et le **Client Secret**, puis **Save**.
2. Sur la même page, désactive **Email**. Discord doit être la seule porte d'entrée.
3. Laisse **Allow new users to sign up** activé. Sinon, personne ne pourrait se connecter la première fois. Ce n'est pas un risque : un inconnu peut se connecter, mais il ne voit rien tant qu'il n'est pas dans la table `membres`.
4. Laisse **Allow manual linking** et **Allow anonymous sign-ins** désactivés.

## 5. Autoriser l'adresse du site
Supabase ne renvoie les gens, après connexion, que vers les adresses de cette liste.

1. Ouvre **Authentication** > **URL Configuration**.
2. **Site URL** : `http://localhost:8090`
3. **Redirect URLs** : ajoute `http://localhost:8090/**`

C'est l'adresse de test sur ton Mac. Pour l'ouvrir, lance d'abord `python3 -m http.server 8090 --bind 127.0.0.1 --directory ~/Documents/HellBound` dans le Terminal. 

Pour le site en ligne :
1. **Site URL** : `https://billygoat001.github.io/HellBound/`
2. **Redirect URLs** : ajoute `https://billygoat001.github.io/HellBound/**`, et garde l'adresse `localhost` pour tester.

## 6. T'ajouter comme admin
1. Dans Discord : Paramètres utilisateur > **Avancés** > active le **Mode développeur**.
2. Fais un clic droit sur ton nom, puis **Copier l'identifiant utilisateur**. C'est un nombre de 17 à 20 chiffres, pas ton pseudo.
3. Dans le **SQL Editor**, crée une nouvelle requête, remplace l'identifiant et le pseudo, puis **Run** :

```sql
insert into public.membres (discord_id, pseudo, couleur, role)
values ('000000000000000000', 'TonPseudo', '#3b6fe0', 'admin');
```

Garde les apostrophes autour de l'identifiant.

Pour ajouter quelqu'un d'autre, demande-lui de se connecter au site : son identifiant s'affiche en haut, il te l'envoie. Fais ensuite pareil avec `'editeur'` à la place de `'admin'`. Pour retirer quelqu'un, son accès est coupé aussitôt :

```sql
delete from public.membres where discord_id = '000000000000000000';
```

## 7. Vérifier
1. Dans le **SQL Editor**, colle le contenu de `supabase/verifier.sql`, puis **Run**.
2. Les lignes 1 à 8 doivent afficher **OK** (les lignes 9 à 11 aussi, une fois `etape-3.sql` et `etape-4.sql` installés). Sinon, envoie-moi le résultat et arrête-toi là.

## 8. Ce que tu m'envoies
Clique sur **Connect** en haut du projet et copie :
- l'adresse du projet : `https://xxxx.supabase.co`
- la clé publique : `sb_publishable_…`

Vérifie bien que la clé commence par `sb_publishable_`, et pas par `sb_secret_`.

## Bon à savoir
- **Mise en pause** : sur l'offre gratuite, un projet peu utilisé pendant 7 jours est mis en pause. Il se relance depuis le tableau de bord.
- **Secret divulgué par erreur** : génère un nouveau secret dans Discord (**OAuth2** > **Reset Secret**), puis remplace-le dans Supabase.

Sources : [connexion Discord](https://supabase.com/docs/guides/auth/social-login/auth-discord), [adresses de retour](https://supabase.com/docs/guides/auth/redirect-urls), [clés](https://supabase.com/docs/guides/getting-started/api-keys), [exposition des tables](https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically), [mise en pause](https://supabase.com/docs/guides/platform/free-project-pausing).
