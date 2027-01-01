/* Synchronisation du tableau. Aucun affichage ni réseau ici : tout passe par « liens »,
   ce qui permet de tester ce fichier seul (tests/synchro.test.js).

   Principe : « base » est la dernière version confirmée par le serveur, « state » ce que l'on voit.
   Leur différence est ce qui reste à envoyer. Quand un changement arrive, un champ non touché ici
   prend la valeur reçue ; un champ modifié ici et pas encore envoyé garde la sienne, et partira ensuite. */
const Synchro = (() => {
  const SORTES = {
    team:    ['teams',    ['emoji', 'name', 'color', 'assist', 'x', 'y']],
    person:  ['people',   ['name', 'role', 'team', 'zone', 'x', 'y']],
    manager: ['managers', ['name', 'job', 'color', 'x', 'y']],
    note:    ['notes',    ['text', 'x', 'y']],
    link:    ['links',    ['a', 'b']]
  };
  /* Champs qui n'ont de sens qu'ensemble : sinon on mélangerait le roster de l'un et le poste de l'autre */
  const GROUPES = [['team', 'zone', 'role'], ['x', 'y']];
  const groupe = k => GROUPES.find(g => g.includes(k)) || [k];
  const pareil = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const extraire = (o, champs) => Object.fromEntries(champs.map(k => [k, o[k]]));

  function aPlat(state) {
    const m = new Map([['board', { type: 'board', data: { title: state.title } }]]);
    for (const [type, [liste, champs]] of Object.entries(SORTES))
      for (const o of state[liste]) m.set(o.id, { type, data: extraire(o, champs) });
    return m;
  }

  /* Ce qu'il faut envoyer. « deplace » : bloc en cours de déplacement, dont on n'envoie pas la position. */
  function difference(base, state, deplace) {
    const creer = [], modifier = [], supprimer = [], ici = aPlat(state);
    for (const [id, { type, data }] of ici) {
      const b = base.get(id);
      if (!b) { if (type !== 'board') creer.push({ op: 'creer', id, type, data }); continue; }
      const champs = {};
      for (const k of Object.keys(data)) {
        if (id === deplace && (k === 'x' || k === 'y')) continue;
        if (!pareil(data[k], b.data[k])) for (const g of groupe(k)) if (g in data) champs[g] = data[g];
      }
      if (Object.keys(champs).length) modifier.push({ op: 'modifier', id, champs });
    }
    for (const id of base.keys()) if (!ici.has(id)) supprimer.push({ op: 'supprimer', id });
    /* supprimer en dernier : un joueur sorti d'un roster supprimé ne doit pas partir avec lui */
    return [...creer, ...modifier, ...supprimer];
  }

  /* Applique un élément reçu. Modifie les objets sur place : un déplacement en cours garde le sien. */
  function fusionner(base, state, { id, type, data, ordre }, dur) {
    const b = base.get(id);
    if (id === 'board') {
      if (!data) return;
      if (dur || !b || pareil(state.title, b.data.title)) state.title = data.title;
      base.set(id, { type, data });
      return;
    }
    if (!data) {
      for (const [liste] of Object.values(SORTES)) {
        const i = state[liste].findIndex(o => o.id === id);
        if (i >= 0) state[liste].splice(i, 1);
      }
      base.delete(id);
      return;
    }
    if (!SORTES[type]) return;
    const [liste, champs] = SORTES[type], o = state[liste].find(o => o.id === id);
    if (o) {
      const libre = k => dur || (b && groupe(k).every(g => !(g in b.data) || pareil(o[g], b.data[g])));
      for (const k of champs.filter(libre)) o[k] = structuredClone(data[k]);
      o.ordre = ordre;
    } else if (dur || !b) state[liste].push({ id, ...structuredClone(extraire(data, champs)), ordre });
    /* sinon : supprimé ici, la suppression n'est pas encore partie */
    base.set(id, { type, data });
  }

  const trier = state => {
    for (const [liste] of Object.values(SORTES))
      state[liste].sort((a, b) => a.ordre === b.ordre ? 0 : a.ordre === undefined ? 1 : b.ordre === undefined ? -1 : a.ordre - b.ordre);
  };

  const REFUS = {
    '23P01': 'Ce poste vient d’être pris',
    '23503': 'Ce roster vient d’être supprimé',
    'P0002': 'Cet élément vient d’être supprimé'
  };

  /* liens : {
       appeler(ops), charger(), derniereRev()  → { ok } | { refus: code } | { panne: true }
       etat()            l'objet state
       deplace()         identifiant du bloc en cours de déplacement
       affiche(premiere) après un changement venu du serveur
       verrou(oui)       bloque ou débloque l'édition
       signaler(texte), exclu()
     } */
  function demarrer(liens, temps = globalThis) {
    const attendre = (f, d) => temps.setTimeout(f, d);
    let base = new Map(), rev = 0, pret = false, serveur = false, canal = false, ferme = false;
    let envoi = false, chargement = false, encore = null;
    let minuteur, premier = null, trou, reprise, file = new Map(), attendu = 0;

    const libre = () => pret && serveur && canal && !ferme;
    const enRetard = () => file.size > 0 || attendu > rev;
    const verrou = () => liens.verrou(!libre());

    function planifier(delai = 0) {
      if (ferme) return;
      const t = temps.Date.now();
      premier ??= t;
      temps.clearTimeout(minuteur);
      /* frappe continue : on envoie quand même au moins toutes les 3 secondes */
      minuteur = attendre(envoyer, Math.max(0, Math.min(delai, premier + 3000 - t)));
    }

    async function envoyer() {
      temps.clearTimeout(minuteur); premier = null;
      if (envoi || chargement || !libre() || enRetard()) return; /* relancé à la fin de ce qui bloque */
      const ops = difference(base, liens.etat(), liens.deplace());
      if (!ops.length) return;
      envoi = true;
      const r = await liens.appeler(ops);
      envoi = false;
      if (ferme) return;
      if (r.panne) return panne();
      if (r.refus) { liens.signaler(REFUS[r.refus] || 'Modification refusée, tableau rechargé'); return recharger(true); }
      recevoir(r.ok);
      if (premier === null) planifier();
    }

    function recevoir(m) {
      if (ferme) return;
      if (!m.elements) return void recharger();
      if (m.avant === m.apres) attendu = Math.max(attendu, m.apres);
      else if (!pret || m.apres > rev) file.set(m.avant, m);
      if (pret && !chargement) vider();
    }

    /* Applique les messages dans l'ordre ; s'il en manque un, attend un peu puis recharge tout */
    function vider() {
      let change = false, m;
      for (const [k, v] of file) if (v.apres <= rev) file.delete(k);
      while ((m = file.get(rev))) {
        file.delete(rev);
        m.elements.forEach(e => fusionner(base, liens.etat(), e));
        rev = m.apres; change = true;
      }
      if (change) { trier(liens.etat()); liens.affiche(false); }
      temps.clearTimeout(trou);
      if (enRetard()) trou = attendre(() => recharger(), 1500);
      else if (change && premier === null) planifier();
    }

    /* dur : abandonne les changements locaux, après un refus du serveur */
    async function recharger(dur = false) {
      if (ferme) return;
      if (chargement) { encore = encore || dur; return; }
      chargement = true;
      const avant = rev, r = await liens.charger();
      chargement = false;
      if (ferme) return;
      const suite = encore; encore = null;
      if (r.refus || (r.ok && !r.ok.elements.some(e => e.id === 'board'))) return liens.exclu();
      if (r.panne) { if (dur || suite) encore = true; return panne(); }
      if (rev !== avant && r.ok.rev < rev) return recharger(dur || suite === true);

      const state = liens.etat(), premiere = !pret, net = dur || suite === true || premiere;
      const recus = new Set(r.ok.elements.map(e => e.id));
      const absents = net ? [...aPlat(state).keys()] : [...base.keys()];
      absents.filter(id => !recus.has(id)).forEach(id => fusionner(base, state, { id, data: null }));
      r.ok.elements.forEach(e => fusionner(base, state, e, net));
      rev = r.ok.rev; attendu = 0; pret = serveur = true;
      temps.clearTimeout(reprise); reprise = null;
      trier(state); liens.affiche(premiere); verrou();
      if (suite !== null && !net) return recharger();
      vider(); planifier();
    }

    function panne() {
      serveur = false; verrou();
      reprise ??= attendre(() => { reprise = null; recharger(); }, 3000);
    }

    /* Filet de sécurité : un message perdu sans suite, ou un accès retiré */
    async function sonder() {
      if (ferme || !libre() || envoi || chargement || enRetard()) return;
      const r = await liens.derniereRev();
      if (ferme) return;
      if (r.panne) return panne();
      if (r.refus || r.ok === null || (r.ok > rev && !envoi && !enRetard())) recharger();
    }

    return {
      planifier, recevoir, sonder,
      envoyer,
      canal(ok) { if (ferme) return; canal = ok; verrou(); if (ok) recharger(); },
      horsLigne: () => { if (!ferme) panne(); },
      enAttente: () => pret && !ferme && (envoi || difference(base, liens.etat(), null).length > 0),
      connu: id => base.get(id)?.data,
      fermer() { ferme = true; [minuteur, trou, reprise].forEach(t => temps.clearTimeout(t)); }
    };
  }

  return { demarrer, difference, fusionner, aPlat };
})();
if (typeof module !== 'undefined') module.exports = Synchro;
