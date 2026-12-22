import { afterAll, expect, test } from 'bun:test';
import { existsSync, readdirSync } from 'node:fs';

import { LEAKS, miniApp, table } from './admin-reach-app';

/**
 * **LE CROCHET DE FIN NE PAIE PAS LES CONSTRUCTIONS DU FICHIER** (#25845). Chaque construction écrit une trentaine
 * d'entrées sur le disque ; garder toutes celles d'un fichier pour un seul `rmSync` final faisait de `afterAll` le
 * seul crochet dont le coût croissait avec le nombre de témoins. Mesuré le 2026-12-22 sous charge : 5 515 entrées pour
 * `admin-reach-audits.test.ts`, de 4,2 à 5,0 s de suppression, et 2 rouges `(unnamed)` sur 10 passages. Chaque
 * construction rend donc son arbre avant de rendre son verdict, et l'espace de travail reste vide entre deux témoins.
 */
const { buildApp, dispose, workspace } = miniApp();
afterAll(dispose);

test('une construction verte ne laisse rien sur le disque', async () => {
  expect(await buildApp({})).toBeNull();
  expect(readdirSync(workspace)).toEqual([]);
});

test('une construction rouge rend son verdict et ne laisse rien sur le disque', async () => {
  const verdict = await buildApp({
    'src/routes/route-table.ts': table({ routes: "about: { pattern: '/about', screen: () => import('@/routes/admin-users') }," }),
  });
  expect(verdict).toContain(LEAKS);
  expect(readdirSync(workspace)).toEqual([]);
});

test('dispose retire l’espace de travail', () => {
  const other = miniApp();
  other.dispose();
  expect(existsSync(other.workspace)).toBe(false);
});
