/* Relie le tableau (index.html), la synchronisation (synchro.js) et Supabase. */
const Partage = (() => {
  const zone = $('#etat'), vide = () => !['teams', 'people', 'managers', 'notes'].some(k => state[k].length);
  let sb, moi, canal, relance, sonde, charge = false;

  const message = t => { zone.textContent = t; zone.hidden = !t; };
  function bloquer(oui) {
    world.inert = $('#side').inert = oui; /* la caméra, elle, reste libre */
    $('#title').readOnly = oui;
    if (oui) closePop();
  }

  /* { ok } : réponse. { refus } : la base a dit non. { panne } : réseau ou service, on réessaiera. */
  async function appel(requete) {
    try {
      const { data, error } = await requete.abortSignal(AbortSignal.timeout(15000));
      if (!error) return { ok: data };
      if (/^(22|23|42|P0)/.test(error.code || '')) return { refus: error.code };
      console.warn('Supabase :', error.code, error.message);
    } catch (e) { console.warn('Supabase :', e.message); }
    return { panne: true };
  }

  function afficher(premiere) {
    /* joueur ajouté ici à un roster que quelqu'un vient de supprimer */
    state.people = state.people.filter(p => !p.team || team(p.team));
    if (popPour && !node(popPour)) closePop();
    const avant = new Map([...world.querySelectorAll('.item')].map(e => [e.dataset.id, [e.offsetLeft, e.offsetTop]]));
    render(); Journal.nouveau();
    if (premiere) return fit(true);
    /* un bloc déplacé par quelqu'un d'autre glisse jusqu'à sa nouvelle place */
    for (const [id, [x, y]] of avant) {
      const o = node(id);
      if (o && id !== enDeplacement && (o.x !== x || o.y !== y)) settle(id, x, y);
    }
  }

  async function ecouter() {
    await sb.realtime.setAuth(); /* canal privé : la base vérifie que l'on est membre */
    if (!partage) return;
    const c = canal = sb.channel('tableau', { config: { private: true } });
    c.on('broadcast', { event: 'changement' }, ({ payload }) => { if (c === canal) partage?.recevoir(payload); })
      .subscribe(statut => {
        if (c !== canal || !partage) return;
        const ok = statut === 'SUBSCRIBED';
        clearTimeout(relance);
        if (!ok) relance = setTimeout(() => { canal = null; sb.removeChannel(c); ecouter(); }, 8000);
        partage.canal(ok);
      });
  }

  function ouvrir(client, profil) {
    fermer('Chargement…');
    sb = client; moi = profil;
    partage = Synchro.demarrer({
      appeler: ops => appel(sb.rpc('appliquer', { changements: ops })),
      charger: () => appel(sb.rpc('charger')),
      derniereRev: async () => {
        const r = await appel(sb.from('journal').select('id').order('id', { ascending: false }).limit(1));
        return r.ok ? { ok: r.ok[0]?.id ?? null } : r;
      },
      etat: () => state,
      deplace: () => enDeplacement,
      affiche: premiere => { charge = true; afficher(premiere); },
      verrou: oui => { bloquer(oui); message(!oui ? '' : charge ? 'Connexion perdue. Modifications bloquées, reconnexion…' : 'Chargement…'); },
      signaler: toast,
      exclu: () => fermer('Tu n’as plus accès à ce tableau')
    });
    sonde = setInterval(() => document.hidden || partage?.sonder(), 30000);
    ecouter();
    Curseurs.ouvrir(sb, moi);
    Journal.connecter(sb);
  }

  function fermer(texte) {
    Curseurs.fermer(); Journal.fermer();
    partage?.fermer(); partage = null; charge = false;
    clearInterval(sonde); clearTimeout(relance);
    if (canal) { const c = canal; canal = null; sb.removeChannel(c); }
    state = emptyBoard(); selected = null;
    render(); bloquer(true); message(texte);
  }

  if (!LOCAL) {
    addEventListener('offline', () => partage?.horsLigne());
    document.addEventListener('visibilitychange', () => document.hidden ? partage?.envoyer() : partage?.sonder());
    addEventListener('beforeunload', e => { if (partage?.enAttente()) { partage.envoyer(); e.preventDefault(); } });

    /* Import : l'admin dépose son fichier structure-esport.json sur un tableau encore vide */
    addEventListener('dragover', e => e.preventDefault());
    addEventListener('drop', async e => {
      e.preventDefault();
      const f = e.dataTransfer.files[0];
      if (!f || !partage || world.inert) return;
      if (moi.role !== 'admin') return toast('Seul un admin peut importer');
      if (!vide()) return toast('Import impossible : le tableau n’est pas vide');
      let s;
      try { s = clean(JSON.parse(await f.text())); } catch { return toast('Ce fichier n’est pas un tableau Hellbound'); }
      if (!confirm(`Importer ${s.teams.length} rosters, ${s.people.length} joueurs, ${s.managers.length} managers et ${s.notes.length} notes ?`) || !partage || !vide()) return;
      Object.assign(state, s, { title: s.title || state.title });
      tidy(); render(); fit(true); save();
    });
  }
  return { ouvrir, fermer };
})();
