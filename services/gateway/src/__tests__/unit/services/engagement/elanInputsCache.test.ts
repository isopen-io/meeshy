import { describe, it, expect } from '@jest/globals';
import { ElanInputsCache, type ElanInputs } from '../../../../services/engagement/elanInputsCache';

describe('ElanInputsCache', () => {
  const inputs = (engagementScore: number): ElanInputs => ({
    recentFamilies: [], achievementCount: 0, badgeThresholds: [], engagementScore, levelRecord: null, levelMaxLifetime: null, timezone: null, verified: true, isAccount: true,
  });

  it('ne dépasse jamais sa borne, même quand rien n’est périmé : la plus ancienne entrée part', () => {
    const cache = new ElanInputsCache(2);

    cache.set('a', 7, inputs(1), 0);
    cache.set('b', 7, inputs(2), 1);
    cache.set('c', 7, inputs(3), 2);

    expect(['a', 'b', 'c'].map((userId) => cache.get(userId, 7, 3)?.engagementScore)).toEqual([undefined, 2, 3]);
  });

  it('une entrée vaut une minute, pour la fenêtre du barème qui l’a lue', () => {
    const cache = new ElanInputsCache();
    cache.set('a', 7, inputs(1), 0);

    expect(cache.get('a', 7, 59_999)).not.toBeNull();
    expect(cache.get('a', 7, 60_000)).toBeNull();
    expect(cache.get('a', 14, 1)).toBeNull();
  });
});
