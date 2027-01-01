/* Lit un vrai journal produit par PostgreSQL (lancé par supabase/tests/lancer.sh) :
   chaque action doit avoir sa phrase. */
const assert = require('node:assert'), R = require('../recit.js');
const lignes = JSON.parse(require('node:fs').readFileSync(process.argv[2], 'utf8'));
const e = R.regrouper(lignes).map(x => { try { return R.raconter(x.lignes, () => 'X').texte; } catch (err) { return `ERREUR ${err.message} sur ${x.lignes[0].action} ${x.lignes[0].type}`; } });
const rates = e.filter(t => t.startsWith('ERREUR') || t === 'a fait un changement');
assert.deepEqual(rates, [], rates.join('\n'));
console.log(` ok  ${lignes.length} lignes du vrai journal racontées, dont : ${e.at(-1)}`);
