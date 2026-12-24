// Témoins de la planche : chaque vue a sa capture et sa ligne dans le texte, la page est autonome, les durées
// demandées sont là, et aucun texte d'interface n'explique l'envoi ou la conservation (#26338, #26346).
// Usage : node --test docs/product/reglages-conversation-vue-finale/planche.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, 'planche.html'), 'utf8');
const fonds = readFileSync(join(here, 'fonds.css'), 'utf8');
const texte = readFileSync(join(here, '..', 'reglages-conversation-vue-finale.md'), 'utf8');
const ecrans = html.slice(html.indexOf('const g='));
const vues = [...html.matchAll(/^\{id:'([A-Z]\d)'/gm)].map(([, id]) => id);

test('chaque vue a sa capture et sa ligne dans le texte, et aucune capture n’est orpheline', () => {
  assert.equal(vues.length, 25);
  for (const id of vues) {
    assert.ok(existsSync(join(here, 'vues', `${id}.png`)), `la capture ${id}.png existe`);
    assert.ok(texte.includes(`reglages-conversation-vue-finale/vues/${id}.png`), `${id} est dans le texte`);
  }
  assert.deepEqual(readdirSync(join(here, 'vues')).sort(), vues.map((id) => `${id}.png`).sort());
});

test('la page ne charge aucune ressource distante', () => {
  assert.doesNotMatch(html, /https?:\/\//);
  assert.doesNotMatch(fonds, /url\("?https?:/);
});

test('chaque fond dessiné existe en clair et en sombre', () => {
  const cles = [...ecrans.matchAll(/(?:peau\(|fond:|\?|:)'?(prisme|bulles|aurore|maille|plume|monogramme|constellation)'/g)].map(([, cle]) => cle);
  assert.ok(new Set(cles).size >= 6);
  for (const cle of new Set(cles)) {
    for (const schema of ['light', 'dark']) assert.ok(fonds.includes(`.${schema} .f-${cle}{`), `${cle} en ${schema}`);
  }
});

test('la durée se choisit par puces ou se tape en minutes, avec sa valeur en clair', () => {
  assert.ok(ecrans.includes("ch:['Désactivée','30 min','1 h','12 h','24 h','7 j','1 mois','3 mois','9 mois','1 an']"));
  for (const valeur of ['= 1 heure', '= 14 jours', '≈ 2 mois 9 jours', '5 ans maximum']) assert.ok(ecrans.includes(valeur), valeur);
});

test('le fond se choisit pour moi et pour tous, avec une image ou une vidéo', () => {
  assert.ok(ecrans.includes("fondc:'Fond commun'") && ecrans.includes("sec('Fond','Tout voir',1)"));
  assert.ok(ecrans.includes("sec('Fond commun','Tout voir',1)"), 'le groupe a aussi son fond commun');
  for (const mot of ["['Commun',", "['Photo, vidéo',", "choisir('Choisir','images')", "choisir('Caméra','camera')", 'Awa a changé le fond']) assert.ok(ecrans.includes(mot), mot);
});

test('chaque affichage a sa vignette et son aperçu', () => {
  for (const nom of ['Automatique', 'Bulles', 'Script', 'Focal', 'Résumé', 'Rivière']) assert.ok(ecrans.includes(`['${nom}',`), nom);
});

test('aucun texte d’interface n’explique l’envoi ou la conservation, ni ne promet une disparition', () => {
  assert.doesNotMatch(ecrans, /effac|détrui|supprimée?s?\b/i);
  assert.doesNotMatch(ecrans, /en garde|copie|treize mois|13 mois|reçus? ou non|(?:quitte|quittent) la conversation|après (?:l['’]envoi|que tous)/i);
});
