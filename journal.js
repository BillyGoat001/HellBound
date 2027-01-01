/* Panneau du journal : lecture seule. Les phrases viennent de recit.js, les droits de la base. */
const Journal = (() => {
  const PAGE = 300, COLONNES = 'id,quand,qui,qui_pseudo,action,element,type,avant,apres,groupe';
  const panneau = $('#journal'), q = s => panneau.querySelector(s);
  const liste = q('.lignes'), info = q('.info'), plus = q('.plus'), fQui = q('[name=qui]'), fRoster = q('[name=roster]'), fDu = q('[name=du]'), fAu = q('[name=au]');
  let sb = null, lignes = new Map(), vieux = null, fini = false, tour = 0, attente;
  const noms = new Map();       /* éléments supprimés -> nom */
  const ouverts = new Set();    /* détails dépliés */

  const el = (b, texte, props = {}) => Object.assign(document.createElement(b), { textContent: texte }, props);
  const dire = t => { info.textContent = t; info.hidden = !t; };
  const lire = async r => { const { data, error } = await r; if (error) throw error; return data; };
  const ouvert = () => !panneau.hidden;

  /* ---------- Lecture ---------- */

  /* Lignes plus anciennes que « avant », ou plus récentes que « apres », selon les filtres */
  async function requete({ avant, apres } = {}) {
    const roster = fRoster.value;
    let r = sb.from('journal').select(roster ? 'id,groupe' : COLONNES);
    if (fQui.value) r = r.eq('qui', fQui.value);
    if (fDu.value) r = r.gte('quand', new Date(fDu.value + 'T00:00').toISOString());
    if (fAu.value) { const d = new Date(fAu.value + 'T00:00'); d.setDate(d.getDate() + 1); r = r.lt('quand', d.toISOString()); }
    if (/^[\w-]{1,40}$/.test(roster)) r = r.or([`element.eq.${roster}`, ...['avant', 'apres'].flatMap(c => ['team', 'a', 'b'].map(k => `${c}->>${k}.eq.${roster}`))].join());
    if (avant != null) r = r.lt('id', avant);
    if (apres != null) r = r.gt('id', apres);
    const trouves = await lire(r.order('id', { ascending: apres != null }).limit(PAGE));
    let recues = trouves;
    if (roster) { /* l'action entière, pas seulement les lignes qui citent ce roster */
      const g = [...new Set(trouves.map(l => l.groupe))]; recues = [];
      for (let i = 0; i < g.length; i += 40) recues.push(...await lire(sb.from('journal').select(COLONNES).in('groupe', g.slice(i, i + 40)).order('id', { ascending: false }).limit(1000)));
    }
    return { recues, vieux: trouves.length ? Math.min(...trouves.map(l => l.id)) : null, complet: trouves.length < PAGE };
  }

  /* Nom d'un élément cité : celui d'aujourd'hui, sinon le dernier connu dans le journal */
  function nomDe(source) {
    const connus = new Map();
    for (const l of [...source].sort((a, b) => a.id - b.id)) connus.set(l.element, Recit.nommer(l.type, l.apres || l.avant));
    return id => {
      const o = node(id);
      if (o) return Recit.nommer(team(id) ? 'team' : 'text' in o ? 'note' : 'job' in o ? 'manager' : 'person', o);
      return connus.get(id) || noms.get(id) || 'un élément supprimé';
    };
  }
  async function chercherNoms(source) {
    const ici = new Set([...source].map(l => l.element));
    const manquants = [...Recit.cites([...source])].filter(id => !node(id) && !noms.has(id) && !ici.has(id));
    for (let i = 0; i < manquants.length; i += 80)
      for (const l of await lire(sb.from('journal').select('id,element,type,avant').eq('action', 'suppression').in('element', manquants.slice(i, i + 80)).limit(1000)))
        noms.set(l.element, Recit.nommer(l.type, l.avant));
  }
  function entrees(source, complet) {
    let l = [...source];
    /* la plus ancienne action chargée est peut-être coupée en deux : on l'affichera avec la suite */
    if (!complet && !fRoster.value && l.length) { const g = l.reduce((a, b) => a.id < b.id ? a : b).groupe; l = l.filter(x => x.groupe !== g); }
    const nom = nomDe(l);
    /* une ligne imprévue ne doit pas masquer tout le journal */
    const raconter = ls => { try { return Recit.raconter(ls, nom); } catch (e) { console.warn('Journal :', e.message); return { texte: 'a fait un changement', detail: '' }; } };
    return Recit.regrouper(l).map(e => ({ ...e, cle: e.lignes[0].id, ...raconter(e.lignes) }));
  }

  async function charger(suite) {
    if (!sb) return;
    const t = suite ? tour : ++tour;
    if (!suite) { lignes = new Map(); vieux = null; fini = false; liste.replaceChildren(); dire('Chargement…'); }
    plus.hidden = true;
    try {
      const r = await requete({ avant: suite ? vieux : null });
      await chercherNoms(r.recues);
      if (t !== tour) return; /* les filtres ont changé entre-temps */
      r.recues.forEach(l => lignes.set(l.id, l));
      vieux = r.vieux ?? vieux; fini = r.complet;
      afficher();
    } catch (e) {
      if (t !== tour) return;
      console.warn('Journal :', e.message);
      dire('Journal indisponible pour le moment.'); plus.hidden = false; plus.textContent = 'Réessayer';
    }
  }

  /* Un changement vient d'arriver : on ne lit que la suite */
  function nouveau() {
    if (!sb || !ouvert()) return;
    clearTimeout(attente);
    attente = setTimeout(async () => {
      const t = tour;
      if (!lignes.size) return charger();
      try {
        let r;
        do {
          r = await requete({ apres: Math.max(...lignes.keys()) });
          await chercherNoms(r.recues);
          if (t !== tour) return;
          r.recues.forEach(l => lignes.set(l.id, l));
        } while (!r.complet);
        afficher();
      } catch (e) { console.warn('Journal :', e.message); }
    }, 800);
  }

  /* ---------- Affichage : textContent partout, rien n'est interprété comme du HTML ---------- */

  const moment = q => new Date(q).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', ...(new Date(q).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }), hour: '2-digit', minute: '2-digit' }).replace(',', '');
  function afficher() {
    const tout = entrees(lignes.values(), fini);
    liste.replaceChildren(...tout.map(e => {
      const d = el('div', '', { className: 'ligne' }), p = el('p', '');
      p.append(el('b', e.pseudo), ' ' + e.texte);
      d.append(el('time', moment(e.fin)), p);
      if (e.detail) {
        const x = el('details', ''); x.open = ouverts.has(e.cle);
        x.append(el('summary', 'Voir le contenu'), el('pre', e.detail));
        x.ontoggle = () => x.open ? ouverts.add(e.cle) : ouverts.delete(e.cle);
        d.append(x);
      }
      return d;
    }));
    dire(tout.length ? '' : fini ? 'Aucun changement à afficher.' : 'Rien dans cette partie du journal.');
    plus.hidden = fini; plus.textContent = 'Voir plus ancien';
  }

  async function remplirFiltres() {
    try {
      const [membres, supprimes] = await Promise.all([
        lire(sb.from('membres').select('discord_id,pseudo').order('pseudo')),
        lire(sb.from('journal').select('id,element,type,avant').eq('action', 'suppression').eq('type', 'team').order('id', { ascending: false }).limit(200))]);
      supprimes.forEach(l => noms.set(l.element, Recit.nommer('team', l.avant)));
      const options = (s, tous, l) => { const v = s.value; s.replaceChildren(new Option(tous, ''), ...l.map(([t, id]) => new Option(t, id))); s.value = v; if (s.selectedIndex < 0) s.value = ''; };
      options(fQui, 'Tout le monde', membres.map(m => [m.pseudo, m.discord_id]));
      options(fRoster, 'Tous les rosters', [...state.teams.map(t => [Recit.nommer('team', t), t.id]), ...supprimes.filter(l => !team(l.element)).map(l => [`${Recit.nommer('team', l.avant)} (supprimé)`, l.element])]);
    } catch (e) { console.warn('Journal :', e.message); }
  }

  /* ---------- Export : tout ce qui correspond aux filtres, pas seulement ce qui est à l'écran ---------- */

  async function exporter() {
    const bouton = q('.csv'), tout = new Map(), t = tour; bouton.disabled = true;
    try {
      let avant = null, r, n = 0;
      do { r = await requete({ avant }); r.recues.forEach(l => tout.set(l.id, l)); avant = r.vieux; } while (!r.complet && ++n < 200);
      await chercherNoms(tout.values());
      if (t !== tour) return toast('Filtres modifiés pendant l’export : recommence');
      const rangs = entrees(tout.values(), r.complet).map(e => { const d = new Date(e.fin); return [d.toLocaleDateString('fr-FR'), d.toLocaleTimeString('fr-FR'), e.pseudo, e.texte, e.detail]; });
      const a = el('a', '', { href: URL.createObjectURL(new Blob([Recit.csv([['Date', 'Heure', 'Qui', 'Action', 'Détail'], ...rangs])], { type: 'text/csv' })), download: `journal-hellbound-${new Date().toLocaleDateString('sv')}.csv` });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      toast(`${rangs.length} ligne${rangs.length > 1 ? 's' : ''} exportée${rangs.length > 1 ? 's' : ''}`);
    } catch (e) { console.warn('Journal :', e.message); toast('Export impossible, réessaie'); }
    finally { bouton.disabled = false; }
  }

  function basculer(oui = !ouvert()) {
    if (oui && !sb) return;
    panneau.hidden = !oui; document.body.classList.toggle('avec-journal', oui);
    if (oui) { remplirFiltres(); charger(); } else { tour++; clearTimeout(attente); }
  }
  function fermer() { basculer(false); sb = null; lignes = new Map(); noms.clear(); ouverts.clear(); liste.replaceChildren(); [fQui, fRoster, fDu, fAu].forEach(f => f.value = ''); }

  [fQui, fRoster, fDu, fAu].forEach(f => f.onchange = () => charger());
  plus.onclick = () => charger(lignes.size > 0);
  q('.csv').onclick = exporter;
  q('.fermer').onclick = () => basculer(false);
  return { connecter(client) { sb = client; }, basculer, nouveau, fermer };
})();
