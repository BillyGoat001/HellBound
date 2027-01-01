/* Connexion Discord, par Supabase. Ouvre le tableau partagé aux membres, et le ferme aux autres. */
(() => {
  /* Adresse et clé publiques : n'importe qui peut les lire. C'est la base qui refuse les inconnus. */
  const ADRESSE = 'https://gsrjpodayfvxeriewvkn.supabase.co';
  const CLE = 'sb_publishable_8QCRI6f3Z89waW6mNbP5UQ_drPlc4Hh';

  /* Fichier ouvert en double-clic : Discord ne peut pas y revenir, donc pas de connexion ni d'appel réseau. */
  const zone = document.querySelector('#compte');
  if (LOCAL) { zone.textContent = 'Copie locale, non partagée'; return; }

  /* textContent partout : les pseudos et messages ne sont jamais interprétés comme du HTML */
  const el = (balise, texte, props = {}) => Object.assign(document.createElement(balise), { textContent: texte }, props);
  const montrer = (...contenu) => zone.replaceChildren(...contenu);

  /* Retour de Discord avec une erreur : on la garde, puis on nettoie l'adresse */
  const url = new URL(location.href), retour = new URLSearchParams(url.hash.slice(1));
  const code = url.searchParams.get('error') || retour.get('error');
  const detail = url.searchParams.get('error_description') || retour.get('error_description') || code;
  let erreur = code && (code === 'access_denied' ? 'Connexion annulée' : `Connexion impossible : ${detail}`);
  if (code) window.history.replaceState(null, '', location.pathname);

  const sb = supabase.createClient(ADRESSE, CLE, { auth: { flowType: 'pkce' } });

  const boutonConnexion = () => el('button', 'Se connecter avec Discord', {
    className: 'principal',
    onclick: async e => {
      e.target.disabled = true;
      const { error } = await sb.auth.signInWithOAuth({ provider: 'discord', options: { redirectTo: location.origin + location.pathname } });
      if (error) { erreur = 'Connexion impossible, réessaie'; afficher(null); }
    }
  });
  /* scope local : on ne déconnecte que ce navigateur, pas les autres appareils */
  const boutonSortie = () => el('button', 'Déconnexion', { onclick: () => sb.auth.signOut({ scope: 'local' }) });

  let tour = 0;
  async function afficher(session) {
    const t = ++tour;
    if (!session) {
      Partage.fermer('Connecte-toi avec Discord pour voir le tableau');
      montrer(...(erreur ? [el('span', erreur, { className: 'alerte' })] : []), boutonConnexion());
      return;
    }
    erreur = '';
    const { data, error } = await sb.rpc('mon_profil');
    if (t !== tour) return; /* une connexion ou déconnexion plus récente a pris le relais */
    if (error) Partage.fermer('Impossible de charger le tableau');
    if (error) return montrer(el('span', 'Base injoignable', { className: 'alerte', title: error.message }),
      el('button', 'Réessayer', { onclick: () => afficher(session) }), boutonSortie());
    const moi = data[0];
    if (!moi) {
      Partage.fermer('Tu n’as pas encore accès à ce tableau');
      const id = session.user.identities?.find(i => i.provider === 'discord')?.id || 'inconnu';
      return montrer(el('span', `Accès non autorisé. Envoie cet identifiant à l'admin : ${id}`, { className: 'alerte copiable' }), boutonSortie());
    }
    const rond = el('i', ''); rond.style.background = moi.couleur;
    montrer(rond, el('span', moi.pseudo, { title: moi.role === 'admin' ? 'Admin' : 'Éditeur' }), boutonSortie());
    Partage.ouvrir(sb, moi);
  }

  /* setTimeout : Supabase se bloque si on l'appelle directement pendant cet événement */
  let dernier;
  sb.auth.onAuthStateChange((evenement, session) => {
    const qui = session?.user.id ?? null;
    if (qui === dernier) return; /* simple renouvellement de session */
    dernier = qui;
    setTimeout(() => afficher(session));
  });
})();
