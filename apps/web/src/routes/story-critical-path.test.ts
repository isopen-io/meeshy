import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { chainTo, staticClosure, WEB_SRC } from '@/test-support/static-import-graph';

/**
 * **LA VISIONNEUSE DE STORIES NE CHARGE QUE CE QU'ELLE PEINT AVANT SON PREMIER MÉDIA** (#25632) — mesuré sur `dev`
 * (`88b426a3fc0`) : 447 fichiers avant que la scène de `/story/st-video` porte son média, dont 215 chunks du seul graphe
 * statique de `routes/story.tsx` (574 modules source). Deux imports y faisaient entrer ce que la visionneuse ne peint
 * jamais : `message-blocks.tsx` (la bulle de message) pour un libellé du Prisme, et la loi d'actions des messages pour
 * une table de rôles. Ce témoin nomme la cause si l'un d'eux revient, et plafonne le graphe à sa mesure.
 */

const STORY = join(WEB_SRC, 'routes/story.tsx');

const GUARDED = [
  ['lib/api/query.ts', 'les requêtes de toute l’application (#25658)'],
  ['components/message-blocks.tsx', 'la bulle de message'],
  ['../../../packages/shared/utils/message-action-policy.ts', 'la loi d’actions des messages'],
  ['components/peer-avatar.tsx', 'les signaux de l’avatar d’auteur, arrivés après le média (#25659)'],
  ['lib/view/use-person-avatar-signals.ts', 'le cercle, la batterie et l’humeur de l’auteur (#25659)'],
  ['lib/admin/sections.ts', 'les sections et les adresses de l’administration, pour un rôle'],
  ['components/avatar-ring.tsx', 'le contour de l’avatar et ses films Lottie (#25659)'],
] as const;

/** Mesuré après #25659 et #25658 sur les sources : 311 modules (505 après #25632, 574 avant). Abaisser à chaque baisse ; ne jamais relever pour faire passer. */
const STORY_STATIC_MODULES_CEILING = 311;

describe('le chemin critique de /story (#25632)', () => {
  for (const [target, why] of GUARDED) {
    test(`n’atteint pas ${target} (${why})`, () => {
      expect(chainTo(staticClosure(STORY), join(WEB_SRC, target))).toEqual([]);
    });
  }

  test(`ne dépasse pas ${STORY_STATIC_MODULES_CEILING} modules statiques`, () => {
    expect(staticClosure(STORY).size).toBeLessThanOrEqual(STORY_STATIC_MODULES_CEILING);
  });

  test('le témoin voit ce qu’il garde là où c’est chargé statiquement : le fil d’une conversation', () => {
    const thread = staticClosure(join(WEB_SRC, 'routes/thread.tsx'));
    expect(GUARDED.map(([target]) => thread.has(join(WEB_SRC, target)))).toEqual(GUARDED.map(() => true));
  });

  test('la coque n’ouvre pas `viewability` comme entrée à la demande : un chunk de plus dans la cascade du lecteur (#25751)', () => {
    const main = readFileSync(join(WEB_SRC, 'main.tsx'), 'utf8');
    expect(main.match(/import\(['"]@\/lib\/view\/viewability['"]\)/g) ?? []).toEqual([]);
  });
});
