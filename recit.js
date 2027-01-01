/* Transforme les lignes du journal en phrases. Ni affichage ni réseau : testé par tests/recit.test.js. */
const Recit = (() => {
  const POSTES = { top: 'Top', jgl: 'Jungle', mid: 'Mid', adc: 'ADC', sup: 'Supp', coach: 'Coach', assist: 'Assistant' };
  const TEXTES = ['name', 'text', 'job', 'emoji', 'title'];
  const GROUPABLES = [...TEXTES, 'x', 'y', 'color'];
  const DELAI = 5 * 60000;

  const pareil = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const change = l => l.avant && l.apres ? Object.keys(l.apres).filter(k => !pareil(l.avant[k], l.apres[k])) : [];
  const court = (t, n = 60) => { t = String(t).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
  const de = n => (/^[aeiouàâéèêëîïôöûü]/i.test(n) ? 'd’' : 'de ') + n;
  const sansPrefixe = n => n.trim().replace(/^Hellbound /, '');

  /* Nom à afficher pour un élément, d'après son type et ses données */
  function nommer(type, d) {
    const n = (d?.name || '').trim();
    if (type === 'team') return sansPrefixe(d?.name || '') || 'un roster sans nom';
    if (type === 'manager') return n || 'un manager sans nom';
    if (type === 'note') return d?.text?.trim() ? `la note « ${court(d.text, 30)} »` : 'une note vide';
    return n || 'un joueur sans nom';
  }

  /* Une action = une entrée. Les retouches rapprochées d'un même champ par la même personne sont
     réunies : on garde la valeur avant la première et celle après la dernière. */
  function regrouper(lignes) {
    const groupes = new Map();
    for (const l of [...lignes].sort((a, b) => a.id - b.id)) {
      if (!groupes.has(l.groupe)) groupes.set(l.groupe, []);
      groupes.get(l.groupe).push({ ...l });
    }
    const entrees = [], parPersonne = new Map(), parElement = new Map();
    for (const g of groupes.values()) {
      const t = Date.parse(g.at(-1).quand), p = parPersonne.get(g[0].qui);
      const suite = p && t - p.fin < DELAI && p.lignes.length === g.length && g.every(l => {
        const a = p.lignes.find(x => x.element === l.element), k = change(l);
        if (!a || l.action !== 'modification' || parElement.get(l.element) !== p) return false;
        return a.action === 'creation' ? k.every(x => TEXTES.includes(x))
          : a.action === 'modification' && k.every(x => GROUPABLES.includes(x)) && pareil(change(a), k);
      });
      if (suite) {
        for (const l of g) p.lignes.find(x => x.element === l.element).apres = l.apres;
        p.fin = t; p.id = g.at(-1).id;
        continue;
      }
      const e = { id: g.at(-1).id, fin: t, qui: g[0].qui, pseudo: g[0].qui_pseudo || 'Tableau de bord Supabase', lignes: g };
      entrees.push(e); parPersonne.set(e.qui, e);
      g.forEach(l => parElement.set(l.element, e));
    }
    /* texte tapé puis remis comme avant : rien n'a changé */
    return entrees.filter(e => e.lignes.some(l => l.action !== 'modification' || change(l).length)).sort((a, b) => b.id - a.id);
  }

  /* nom(id) : nom d'un roster ou d'un bloc cité par une ligne */
  function raconter(lignes, nom) {
    const phrases = [], details = [], faits = new Set();
    const dire = (p, ...ls) => { if (!phrases.includes(p)) phrases.push(p); ls.forEach(l => faits.add(l)); };
    const lieu = d => d.zone === 'main' ? `${nom(d.team)} (${POSTES[d.role] || d.role})` : d.zone === 'try' ? `le try-out ${de(nom(d.team))}` : null;
    const depuis = d => d.zone === 'try' ? `du try-out ${de(nom(d.team))}` : de(lieu(d));
    const place = d => [d.team, d.zone, d.zone === 'main' ? d.role : ''].join();
    const qui = l => nommer(l.type, l.avant?.name?.trim() ? l.avant : l.apres || l.avant);

    const crees = lignes.filter(l => l.action === 'creation');
    if (crees.length > 30) {
      const n = (t, s) => { const c = crees.filter(l => l.type === t).length; return c ? [`${c} ${s}${c > 1 ? 's' : ''}`] : []; };
      return { texte: 'a importé un tableau : ' + [...n('team', 'roster'), ...n('person', 'joueur'), ...n('manager', 'manager'), ...n('note', 'note'), ...n('link', 'trait')].join(', '), detail: '' };
    }

    for (const t of lignes.filter(l => l.type === 'team' && l.action === 'suppression')) {
      const siens = lignes.filter(l => l.type === 'person' && l.action === 'suppression' && l.avant.team === t.element);
      const nommes = siens.map(l => l.avant).filter(d => d.name.trim());
      dire(`a supprimé le roster ${nommer('team', t.avant)}` + (nommes.length > 1 ? ` et ses ${nommes.length} joueurs` : nommes.length ? ' et son joueur' : ''), t, ...siens);
      const essais = nommes.filter(d => d.zone === 'try').map(d => d.name.trim() + (d.role ? ` (${POSTES[d.role]})` : ''));
      details.push(...Object.keys(POSTES).flatMap(r => nommes.filter(d => d.zone === 'main' && d.role === r).map(d => `${POSTES[r]} : ${d.name.trim()}`)), ...(essais.length ? [`Try-out : ${essais.join(', ')}`] : []));
    }

    const bouges = lignes.filter(l => l.type === 'person' && l.action === 'modification' && place(l.avant) !== place(l.apres));
    for (const a of bouges) for (const b of bouges)
      if (a.id < b.id && !faits.has(a) && !faits.has(b) && a.apres.zone !== 'free' && b.apres.zone !== 'free' && place(a.apres) === place(b.avant) && place(b.apres) === place(a.avant))
        dire(`a échangé ${qui(a)} et ${qui(b)} : ${qui(a)} va dans ${lieu(a.apres)}, ${qui(b)} dans ${lieu(b.apres)}`, a, b);
    for (const l of bouges) {
      if (faits.has(l)) continue;
      const a = l.avant, b = l.apres;
      dire(b.zone === 'free' ? `a sorti ${qui(l)} ${depuis(a)}` : a.zone === 'free' ? `a placé ${qui(l)} dans ${lieu(b)}` : `a déplacé ${qui(l)} ${depuis(a)} vers ${lieu(b)}`, l);
    }

    const secondaires = [];
    for (const l of lignes) {
      const { type, action, avant: a, apres: b } = l, k = change(l), n = qui(l);
      if (faits.has(l) && !k.includes('name')) continue;
      if (action === 'creation') {
        if (type === 'board') dire('a créé le tableau');
        else if (type === 'link') dire(`a relié ${nom(b.a)} à ${nom(b.b)}`);
        else if (type === 'person') dire(`a ajouté ${n}` + (b.zone === 'main' ? ` dans ${lieu(b)}` : b.zone === 'try' ? ` au try-out ${de(nom(b.team))}` : ', sans roster'));
        else if (type === 'note') { dire(b.text.trim() ? `a ajouté une note : « ${court(b.text)} »` : 'a ajouté une note vide'); if (b.text.trim().length > 60) details.push(b.text.trim()); }
        else dire(`a ajouté ${b.name.trim() ? (type === 'team' ? 'le roster ' : 'le manager ') : ''}${n}`);
      } else if (action === 'suppression') {
        if (type === 'link') secondaires.push(`a supprimé le trait entre ${nom(a.a)} et ${nom(a.b)}`);
        else if (type === 'person' && !a.name.trim()) secondaires.push(`a retiré un joueur sans nom${a.zone === 'free' ? '' : ' ' + depuis(a)}`);
        else if (type === 'person') dire(`a retiré ${n}${a.zone === 'free' ? '' : ' ' + depuis(a)}`);
        else if (type === 'note') { dire('a supprimé ' + n); if (a.text.trim()) details.push(a.text.trim()); }
        else { dire(`a supprimé ${a.name.trim() ? 'le manager ' : ''}${n}`); if (a.job.trim()) details.push(`Fonction : ${a.job.trim()}`); }
      } else {
        const nouveau = nommer(type, b);
        if (type === 'board') dire(`a renommé le tableau en « ${court(b.title)} »`);
        if (k.includes('name')) {
          if (type === 'person' && !a.name.trim()) dire(`a ajouté ${nouveau}` + (b.zone === 'main' ? ` dans ${lieu(b)}` : b.zone === 'try' ? ` au try-out ${de(nom(b.team))}` : ', sans roster'));
          else dire(!a.name.trim() ? `a nommé ${type === 'team' ? 'un roster' : 'un manager'} ${nouveau}` : b.name.trim() ? `a renommé ${n} en ${nouveau}` : `a effacé le nom ${de(n)}`);
        }
        if (k.includes('text')) { dire(b.text.trim() ? `a modifié une note : « ${court(b.text)} »` : 'a vidé une note'); details.push(`Avant : ${a.text.trim() || '(vide)'}`, `Après : ${b.text.trim() || '(vide)'}`); }
        if (k.includes('job')) dire(`a changé la fonction ${de(nouveau)} : ${court(a.job) || '(vide)'} → ${court(b.job) || '(vide)'}`);
        if (k.includes('emoji')) dire(b.emoji ? `a mis l’emoji ${b.emoji} à ${nouveau}` : `a retiré l’emoji ${de(nouveau)}`);
        if (k.includes('color')) dire(`a changé la couleur ${de(nouveau)}`);
        if (k.includes('assist')) secondaires.push(b.assist ? `a ajouté le poste d’assistant à ${nouveau}` : `a retiré le poste d’assistant ${de(nouveau)}`);
        if (type === 'person' && !faits.has(l) && k.includes('role')) dire(`a changé le rôle ${de(nouveau)} : ${POSTES[a.role] || 'aucun'} → ${POSTES[b.role] || 'aucun'}`);
        if (!faits.has(l) && (k.includes('x') || k.includes('y')) && (type !== 'person' || b.zone === 'free')) dire(`a déplacé ${type === 'team' ? 'le bloc ' : ''}${nouveau} sur le tableau`);
      }
    }
    /* conséquences d'une autre action (trait coupé, poste vide remplacé) : dites seulement si elles sont seules */
    if (!phrases.length) secondaires.forEach(p => dire(p));
    return { texte: phrases.join(', ') || 'a fait un changement', detail: details.join('\n') };
  }

  /* Identifiants cités par des lignes, pour aller chercher les noms manquants */
  const cites = lignes => new Set(lignes.flatMap(l => [l.avant, l.apres].filter(Boolean).flatMap(d => l.type === 'person' ? [d.team] : l.type === 'link' ? [d.a, d.b] : []).filter(Boolean)));

  /* Excel exécute une cellule qui commence par = + - @ : on la neutralise avec une apostrophe */
  const cellule = v => { v = String(v ?? ''); return '"' + (/^[\s]*[=+\-@\t\r]/.test(v) ? "'" : '') + v.replace(/"/g, '""') + '"'; };
  /* point-virgule et marque UTF-8 : Excel et Numbers en français ouvrent le fichier directement */
  const csv = rangs => '\uFEFF' + rangs.map(r => r.map(cellule).join(';')).join('\r\n') + '\r\n';

  return { regrouper, raconter, nommer, cites, csv };
})();
if (typeof module !== 'undefined') module.exports = Recit;
