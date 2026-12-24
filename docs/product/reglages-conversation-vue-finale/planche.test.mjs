// Témoins de la planche : chaque vue a sa capture et sa ligne dans le texte, la page est autonome, et aucun texte
// d'interface ne promet une disparition définitive des messages (#26338).
// Usage : node --test docs/product/reglages-conversation-vue-finale/planche.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, 'planche.html'), 'utf8');
const texte = readFileSync(join(here, '..', 'reglages-conversation-vue-finale.md'), 'utf8');
const vues = [...html.matchAll(/^\{id:'([A-Z]\d)'/gm)].map(([, id]) => id);

test('chaque vue a sa capture et sa ligne dans le texte', () => {
  assert.equal(vues.length, 17);
  for (const id of vues) {
    assert.ok(existsSync(join(here, 'vues', `${id}.png`)), `la capture ${id}.png existe`);
    assert.ok(texte.includes(`reglages-conversation-vue-finale/vues/${id}.png`), `${id} est dans le texte`);
  }
});

test('la page ne charge aucune ressource distante', () => {
  assert.doesNotMatch(html, /https?:\/\//);
});

test('aucun texte ne dit un message effacé, supprimé ou détruit', () => {
  assert.doesNotMatch(html, /effac|détrui|supprimée?s?\b/i);
});
