import { describe, expect, test } from 'bun:test';

import { advancePosts, POSTS_BATCH } from './posts-window';

describe('advancePosts — six de plus, et la page suivante avant le bas (#20539)', () => {
  const step = (over: Partial<Parameters<typeof advancePosts>[0]> = {}) => advancePosts({ shown: POSTS_BATCH, held: 20, hasNextPage: true, canFetch: true, ...over });

  test('tant que le cache tient plus d’un lot d’avance, rien ne se demande', () => {
    expect(step()).toEqual({ shown: 12, fetches: false });
  });

  test('moins d’un lot restera caché : la page suivante part', () => {
    expect(step({ shown: 12 })).toEqual({ shown: 18, fetches: true });
    expect(step({ shown: 24 })).toEqual({ shown: 26, fetches: true });
  });

  test('sans suite, ou sans réseau, on découvre ce qu’on tient, rien ne part', () => {
    expect(step({ shown: 12, hasNextPage: false }).fetches).toBe(false);
    expect(step({ shown: 12, canFetch: false })).toEqual({ shown: 18, fetches: false });
  });
});
