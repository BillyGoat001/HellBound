/* Plusieurs personnes simulées sur un faux serveur : délais, messages perdus, coupures, refus.
   À la fin, tout le monde doit voir exactement le même tableau que le serveur.
   Lancer : node tests/synchro.test.js [nombre de parties] [première graine] */
const assert = require('node:assert');
const Synchro = require('../synchro.js');

function hasard(g) { return () => { g |= 0; g = g + 0x6D2B79F5 | 0; let t = Math.imul(g ^ g >>> 15, 1 | g); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/* Temps virtuel : une minute de jeu passe en quelques millisecondes */
function horloge() {
  let t = 0, n = 0; const q = new Map();
  return {
    Date: { now: () => t },
    setTimeout: (f, d = 0) => { q.set(++n, { f, a: t + d }); return n; },
    clearTimeout: id => q.delete(id),
    async avancer(ms) {
      const fin = t + ms;
      for (;;) {
        let id = null;
        for (const [k, v] of q) if (v.a <= fin && (id === null || v.a < q.get(id).a)) id = k;
        if (id === null) break;
        const { f, a } = q.get(id); q.delete(id); t = a; f();
        await new Promise(r => setImmediate(r));
      }
      t = fin;
    }
  };
}

/* Mêmes règles que appliquer() dans la base */
function fauxServeur() {
  let el = new Map([['board', { type: 'board', data: { title: 'T' }, ordre: 0 }]]), rev = 1, ordre = 0;
  const abonnes = new Set();
  return {
    abonnes, get rev() { return rev; },
    charger: () => structuredClone({ rev, elements: [...el].map(([id, e]) => ({ id, ...e })) }),
    appliquer(ops) {
      const n = structuredClone(el), vus = new Set(); let r = rev;
      const suppr = id => { if (n.delete(id)) { vus.add(id); r++; } };
      for (const o of structuredClone(ops)) {
        if (o.op === 'creer') { if (n.has(o.id)) return { refus: '23505' }; n.set(o.id, { type: o.type, data: o.data, ordre: ++ordre }); vus.add(o.id); r++; }
        if (o.op === 'modifier') {
          const e = n.get(o.id); if (!e) return { refus: 'P0002' };
          const d = { ...e.data, ...o.champs };
          if (JSON.stringify(d) !== JSON.stringify(e.data)) { e.data = d; vus.add(o.id); r++; }
        }
        if (o.op === 'supprimer') { for (const [id, e] of [...n]) if (e.type === 'person' && e.data.team === o.id) suppr(id); suppr(o.id); }
      }
      const postes = new Set();
      for (const { type, data: d } of n.values()) if (type === 'person') {
        if ((d.zone === 'free') !== (d.team === '') || (d.zone === 'main' && !d.role)) return { refus: '23514' };
        if (d.team && !n.has(d.team)) return { refus: '23503' };
        if (d.zone === 'main') { const k = d.team + d.role; if (postes.has(k)) return { refus: '23P01' }; postes.add(k); }
      }
      const bloc = id => { const e = n.get(id); return e && (e.type !== 'person' || e.data.zone === 'free'); };
      for (const [id, e] of [...n]) if (e.type === 'link' && !(bloc(e.data.a) && bloc(e.data.b))) suppr(id);
      const m = { avant: rev, apres: r, elements: [...vus].map(id => ({ id, ...(n.get(id) || { data: null }) })) };
      el = n; rev = r;
      if (vus.size) for (const a of abonnes) a(structuredClone(m));
      return { ok: structuredClone(m) };
    }
  };
}

const POSTES = ['top', 'jgl', 'mid', 'adc', 'sup'];
function joueur(nom, srv, T, alea) {
  const state = { title: '', teams: [], people: [], managers: [], notes: [], links: [] };
  const s = { nom, state, verrou: true, reseau: true, messages: [], compteur: 0, refus: 0, affichages: 0 };
  const delai = () => 20 + alea() * 300;
  const appel = f => new Promise(res => T.setTimeout(() => {
    if (!s.reseau) return res({ panne: true });
    const r = f();
    /* la réponse peut se perdre alors que le serveur a bien appliqué */
    T.setTimeout(() => res(s.reseau && alea() > .02 ? r : { panne: true }), delai());
  }, delai()));
  let dernier = 0;
  const recu = m => {
    if (!s.reseau || alea() < .03) return; /* message perdu */
    const a = dernier = Math.max(dernier + 1, T.Date.now() + delai());
    T.setTimeout(() => s.reseau && s.sync.recevoir(m), a - T.Date.now());
  };
  srv.abonnes.add(recu);
  s.sync = Synchro.demarrer({
    appeler: ops => appel(() => srv.appliquer(ops)),
    charger: () => appel(() => ({ ok: srv.charger() })),
    derniereRev: () => appel(() => ({ ok: srv.rev })),
    etat: () => state, deplace: () => s.deplace,
    affiche: () => { s.affichages++; state.people = state.people.filter(p => !p.team || state.teams.some(t => t.id === p.team)); },
    verrou: v => s.verrou = v, signaler: m => { s.refus++; s.messages.push(m); }, exclu: () => { throw Error('exclu'); }
  }, T);
  s.coupure = ok => { s.reseau = ok; s.sync.canal(ok); };
  s.sync.canal(true);
  const pris = l => l[Math.floor(alea() * l.length)], id = () => nom + ++s.compteur, xy = () => 22 * Math.floor(alea() * 50);
  s.agir = () => {
    if (s.verrou) return;
    const t = pris(state.teams), p = pris(state.people), n = alea();
    if (n < .08 || !t) state.teams.push({ id: id(), emoji: '', name: '', color: ['#112233'], assist: false, x: xy(), y: xy() });
    else if (n < .25) state.people.push({ id: id(), name: 'n', role: '', team: t.id, zone: 'try', x: 0, y: 0 });
    else if (n < .45 && p) { p.name += nom; return s.sync.planifier(600); }
    else if (n < .55) { t.x = xy(); t.y = xy(); }
    else if (n < .8 && p) {
      const role = pris(POSTES), o = state.people.find(q => q.team === t.id && q.zone === 'main' && q.role === role);
      if (o && o !== p) Object.assign(o, { team: p.team, zone: p.zone, role: p.role, x: p.x, y: p.y });
      Object.assign(p, { team: t.id, zone: 'main', role });
    }
    else if (n < .84 && p) Object.assign(p, { team: '', zone: 'free', role: '', x: xy(), y: xy() });
    else if (n < .88) state.managers.push({ id: id(), name: 'm', job: '', color: ['#112233'], x: 0, y: 0 });
    else if (n < .93 && state.managers.length) state.links.push({ id: id(), a: pris(state.managers).id, b: t.id });
    else if (n < .95) { state.teams = state.teams.filter(x => x !== t); state.people = state.people.filter(x => x.team !== t.id); }
    else if (n < .98 && p) state.people = state.people.filter(x => x !== p);
    else { state.title += nom; return s.sync.planifier(600); }
    s.sync.planifier();
  };
  return s;
}

const vue = s => JSON.stringify(['teams', 'people', 'managers', 'notes', 'links'].map(k => s[k].map(({ ordre, ...o }) => o)).concat(s.title));

async function partie(graine) {
  const alea = hasard(graine), T = horloge(), srv = fauxServeur();
  const gens = ['a', 'b', 'c', 'd'].map(n => joueur(n, srv, T, alea));
  await T.avancer(3000);
  for (let i = 0; i < 150; i++) {
    const g = gens[Math.floor(alea() * 4)];
    if (alea() < .04) g.coupure(!g.reseau); else g.agir();
    await T.avancer(alea() * 500);
  }
  gens.forEach(g => g.reseau || g.coupure(true));
  for (let i = 0; i < 8; i++) { await T.avancer(30000); gens.forEach(g => g.sync.sonder()); }
  await T.avancer(30000);
  const ref = { title: '', teams: [], people: [], managers: [], notes: [], links: [] }, b = new Map();
  srv.charger().elements.sort((x, y) => x.ordre - y.ordre).forEach(e => Synchro.fusionner(b, ref, e));
  for (const g of gens) {
    assert.equal(vue(g.state), vue(ref), `graine ${graine} : ${g.nom} ne voit pas le même tableau`);
    assert(!g.sync.enAttente(), `graine ${graine} : ${g.nom} a encore des changements en attente`);
    assert(!g.verrou, `graine ${graine} : ${g.nom} reste bloqué`);
  }
  return { rev: srv.rev, refus: gens.reduce((n, g) => n + g.refus, 0) };
}

async function cas() {
  /* Deux personnes, sans hasard : réseau parfait, 20 ms */
  const monde = async () => { const T = horloge(), srv = fauxServeur(), g = ['a', 'b'].map(n => joueur(n, srv, T, () => .1)); await T.avancer(2000); return { T, srv, a: g[0], b: g[1] }; };
  let { T, a, b } = await monde();
  a.state.teams.push({ id: 't', emoji: '', name: 'X', color: ['#112233'], assist: false, x: 0, y: 0 }); a.sync.planifier(); await T.avancer(2000);
  a.state.teams[0].name = 'Nom'; b.state.teams[0].x = 44; b.state.teams[0].y = 22; a.sync.planifier(); b.sync.planifier(); await T.avancer(2000);
  for (const g of [a, b]) assert.deepEqual([g.state.teams[0].name, g.state.teams[0].x], ['Nom', 44]);
  console.log(' ok  même bloc, champs différents : les deux changements restent');

  const bloc = b.state.teams[0]; b.deplace = 't'; bloc.x = 777; b.sync.planifier(); a.state.teams[0].x = 88; a.state.teams[0].name = 'Autre'; a.sync.planifier(); await T.avancer(2000);
  assert.deepEqual([bloc.x, bloc.name, a.state.teams[0].x], [777, 'Autre', 88]);
  console.log(' ok  déplacement en cours : pas interrompu, et sa position ne part pas avant le relâchement');
  bloc.x = 110; b.deplace = null; b.sync.planifier(); await T.avancer(2000); assert.equal(a.state.teams[0].x, 110);

  b.state.teams[0].name = 'Autre en cours'; b.sync.planifier(600); a.state.teams[0].name = 'Court'; a.sync.planifier(); await T.avancer(400);
  assert.equal(b.state.teams[0].name, 'Autre en cours'); await T.avancer(3000); assert.equal(a.state.teams[0].name, 'Autre en cours');
  console.log(' ok  saisie en cours : pas écrasée, le dernier qui écrit gagne');

  for (const [g, n] of [[a, 'pa'], [b, 'pb']]) { g.state.people.push({ id: n, name: n, role: 'top', team: 't', zone: 'main', x: 0, y: 0 }); g.sync.planifier(); } await T.avancer(3000);
  assert.equal(a.state.people.length, 1); assert.equal(vue(a.state), vue(b.state)); assert.deepEqual([...a.messages, ...b.messages], ['Ce poste vient d’être pris']);
  console.log(' ok  même poste en même temps : un seul gagne, l’autre est prévenu');

  a.coupure(false); assert(a.verrou); b.state.teams[0].name = 'Pendant la coupure'; b.sync.planifier(); await T.avancer(5000);
  assert.notEqual(a.state.teams[0].name, 'Pendant la coupure'); a.coupure(true); await T.avancer(5000);
  assert.equal(a.state.teams[0].name, 'Pendant la coupure'); assert(!a.verrou);
  console.log(' ok  coupure : édition bloquée, puis tableau à jour au retour');
}

(async () => {
  await cas();
  const n = +process.argv[2] || 300, g0 = +process.argv[3] || 1; let rev = 0, refus = 0;
  for (let g = g0; g < g0 + n; g++) { const r = await partie(g); rev += r.rev; refus += r.refus; }
  console.log(` ok  ${n} parties à 4 personnes : ${rev} changements, ${refus} refus, toujours le même tableau partout`);
})().catch(e => { console.error('ÉCHEC', e.message); process.exit(1); });
