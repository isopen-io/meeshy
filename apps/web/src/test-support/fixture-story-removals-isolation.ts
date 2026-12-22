import { afterEach } from 'bun:test';

import { resetFixtureStoryRemovals } from '@/lib/api/fixture-story-removals';

/**
 * UNE STORY SUPPRIMÉE EN FIXTURES NE L'EST QUE POUR SON TÉMOIN (#25872) — le
 * registre des suppressions vit dans la mémoire du module ou dans le
 * `sessionStorage` du DOM enregistré, et `bun test` joue tous les fichiers
 * dans un seul processus : `st-mienne`, supprimée par un témoin du listing
 * « Mes stories », manquait aux témoins suivants qui l'ouvrent (5 rouges
 * mesurés dans `story-viewer-acts.test.tsx`). Chaque témoin repart du corpus
 * littéral des fixtures.
 */
afterEach(() => {
  resetFixtureStoryRemovals();
});
