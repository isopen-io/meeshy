import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';

import { chainTo, staticClosure, WEB_SRC as SRC } from '@/test-support/static-import-graph';

/**
 * **LES DESSINS DE DÉCOR NE SONT PAS DANS LE CHEMIN CRITIQUE D'UN ÉCRAN DE
 * LECTURE** (#25610) — le catalogue embarqué (`catalog.ts`) importe ~1 Mo de
 * JSON (contours et cadres de bannière), 667 Ko une fois construit
 * (`use-decor-designs-*.js`). Atteint par un import STATIQUE depuis l'avatar
 * d'auteur, il passait AVANT la visionneuse de story : mesuré, 1 904 Ko et 251
 * fichiers avant le premier média de `/story/st-video`. Le contour d'un auteur
 * se décore donc après coup (`author-ring.ts`), et ce témoin garde la règle sur
 * le graphe des imports statiques de chaque écran qui ne PEINT pas de décor
 * comme contenu principal.
 */

const CATALOG = 'lib/profile-decor/catalog.ts';

describe('le catalogue des décors hors du chemin critique (#25610)', () => {
  for (const route of ['routes/story.tsx', 'routes/thread.tsx', 'routes/conversations.tsx', 'routes/feed.tsx']) {
    test(`${route} ne charge pas les dessins de décor avant de se monter`, () => {
      const closure = staticClosure(join(SRC, route));
      const catalog = join(SRC, CATALOG);
      expect(chainTo(closure, catalog)).toEqual([]);
    });
  }

  test('le témoin voit bien le catalogue là où il est chargé statiquement', () => {
    expect(staticClosure(join(SRC, 'lib/profile-decor/use-decor-designs.ts')).has(join(SRC, CATALOG))).toBe(true);
  });
});
