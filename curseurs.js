/* Curseurs des autres et liste des connectés. Rien n'est enregistré.
   Canal séparé du tableau : s'il tombe en panne, les curseurs disparaissent et l'édition continue.
   Pour changer de service un jour, seul ce fichier est à modifier. */
const Curseurs = (() => {
  const calque = $('#curseurs'), liste = $('#presents');
  const onglet = uid(); /* un même membre peut avoir plusieurs fenêtres */
  const INACTIF = 30000, VISIBLES = 6;
  let sb, moi, canal = null, pret = false, relance, essais = 0, menage;
  let membres = new Map(), lecture = 0;      /* identifiant Discord -> { pseudo, couleur } */
  let onglets = new Map();                   /* onglet -> identifiant Discord, les autres seulement */
  const affiches = new Map();                /* onglet -> { el, vu } */
  let souris = null, minuteur = null, dernierEnvoi = 0, derniere = '';

  /* ---------- Envoi ---------- */

  /* Un envoi coûte 1 message + 1 par personne qui le reçoit. On ralentit donc avec le nombre de
     fenêtres : une souris qui bouge coûte au plus 20 messages par seconde, quel que soit ce nombre. */
  const rythme = () => Math.max(250, (onglets.size + 1) * 50);

  function bouger() {
    if (!pret || !onglets.size || document.hidden || minuteur) return;
    minuteur = setTimeout(envoyer, Math.max(0, dernierEnvoi + rythme() - Date.now()));
  }
  function envoyer() {
    clearTimeout(minuteur); minuteur = null;
    if (!pret || !onglets.size) return;
    /* position dans le tableau, pas à l'écran : chacun a sa caméra */
    const p = souris && !document.hidden && inside(...souris) ? toWorld(...souris).map(Math.round) : null;
    if (String(p) === derniere) return;
    derniere = String(p); dernierEnvoi = Date.now();
    canal.send({ type: 'broadcast', event: 'souris', payload: p ? { o: onglet, x: p[0], y: p[1] } : { o: onglet } });
  }
  function sortir() { souris = null; envoyer(); }

  /* ---------- Réception ---------- */

  function retirer(o) { affiches.get(o)?.el.remove(); affiches.delete(o); }

  function recevoir({ o, x, y } = {}) {
    const m = membres.get(onglets.get(o));
    if (!m) return; /* onglet non annoncé par la présence */
    if (!Number.isFinite(x) || !Number.isFinite(y)) return retirer(o);
    let a = affiches.get(o);
    if (!a) {
      const el = document.createElement('div'), nom = document.createElement('span');
      el.className = 'curseur';
      el.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1 1l5 13 2.2-5.8L14 6z" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>';
      nom.textContent = m.pseudo; el.append(nom);
      el.style.setProperty('--c', readable(m.couleur));
      affiches.set(o, a = { el });
      calque.append(el);
    }
    /* la position suivante arrive dans un délai « rythme » : on glisse jusque-là */
    a.el.style.transitionDuration = a.vu ? rythme() + 'ms' : '0s';
    a.el.style.translate = `${x}px ${y}px`;
    a.vu = Date.now();
  }

  async function lireMembres() {
    if (Date.now() - lecture < 10000) return;
    lecture = Date.now();
    const { data } = await sb.from('membres').select('discord_id,pseudo,couleur');
    if (data && canal) { membres = new Map(data.map(m => [m.discord_id, m])); presences(); }
  }

  function presences() {
    if (!canal) return;
    onglets = new Map();
    for (const [id, metas] of Object.entries(canal.presenceState()))
      for (const { onglet: o } of metas) if (typeof o === 'string' && o !== onglet) onglets.set(o, id);
    for (const o of affiches.keys()) if (!onglets.has(o)) retirer(o);
    const ids = new Set(onglets.values());
    if ([...ids].some(id => !membres.has(id))) lireMembres();
    ids.delete(moi.discord_id); /* soi-même est déjà affiché à droite */
    dessinerListe([...ids].map(id => membres.get(id)).filter(Boolean).sort((a, b) => a.pseudo.localeCompare(b.pseudo)));
    derniere = ''; bouger(); /* un nouvel arrivant ne connaît pas encore notre position */
  }

  function dessinerListe(gens) {
    const puce = m => {
      const s = document.createElement('span'), i = document.createElement('i'), b = document.createElement('b');
      i.style.background = m.couleur; b.textContent = s.title = m.pseudo; s.append(i, b); return s;
    };
    const reste = gens.slice(VISIBLES), plus = document.createElement('em');
    plus.textContent = `+${reste.length}`; plus.title = reste.map(m => m.pseudo).join(', ');
    liste.replaceChildren(...gens.slice(0, VISIBLES).map(puce), ...(reste.length ? [plus] : []));
  }

  function vider() {
    pret = false; derniere = ''; onglets = new Map();
    clearTimeout(minuteur); minuteur = null;
    [...affiches.keys()].forEach(retirer); liste.replaceChildren();
  }

  /* ---------- Canal ---------- */

  async function ecouter() {
    await sb.realtime.setAuth(); /* canal privé, réservé aux membres */
    if (!moi || canal) return;
    const c = canal = sb.channel('curseurs', { config: { private: true, presence: { key: moi.discord_id } } });
    c.on('broadcast', { event: 'souris' }, ({ payload }) => { if (c === canal) recevoir(payload); })
      .on('presence', { event: 'sync' }, () => { if (c === canal) presences(); })
      .subscribe(statut => {
        if (c !== canal) return;
        clearTimeout(relance);
        if (statut === 'SUBSCRIBED') { pret = true; essais = 0; c.track({ onglet }); return; }
        vider();
        relance = setTimeout(() => { canal = null; sb.removeChannel(c); ecouter(); }, Math.min(60000, 8000 * 2 ** essais++));
      });
  }

  function ouvrir(client, profil) {
    fermer();
    sb = client; moi = profil; lecture = essais = 0;
    /* souris immobile depuis longtemps : son curseur ne veut plus dire grand-chose */
    menage = setInterval(() => affiches.forEach((a, o) => { if (Date.now() - a.vu > INACTIF) retirer(o); }), 5000);
    ecouter();
  }

  function fermer() {
    clearInterval(menage); clearTimeout(relance); vider(); moi = null;
    if (canal) { const c = canal; canal = null; sb.removeChannel(c); }
  }

  if (!LOCAL) {
    addEventListener('pointermove', e => { if (e.pointerType !== 'touch') { souris = [e.clientX, e.clientY]; bouger(); } }, { capture: true, passive: true });
    canvas.addEventListener('wheel', bouger, { passive: true }); /* la caméra bouge sous la souris */
    document.documentElement.addEventListener('pointerleave', sortir);
    document.addEventListener('visibilitychange', () => { if (document.hidden) sortir(); });
  }
  return { ouvrir, fermer };
})();
