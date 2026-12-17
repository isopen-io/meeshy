import { describe, expect, test } from 'bun:test';

import { finestPerPerson } from './person-dedupe';

const at = (userId: string, precision: 'exact' | 'neighborhood' | 'city', updatedAt = '2026-12-15T10:00:00.000Z') => ({ userId, precision, updatedAt });

describe('une personne = un repère sur la carte (#24047)', () => {
  test('un partage flouté et un point exact de la même personne : le plus fin l’emporte', () => {
    expect(finestPerPerson([at('a', 'city'), at('a', 'exact')])).toEqual([at('a', 'exact')]);
    expect(finestPerPerson([at('a', 'exact'), at('a', 'city')])).toEqual([at('a', 'exact')]);
  });

  test('exact avant quartier avant ville', () => {
    expect(finestPerPerson([at('a', 'city'), at('a', 'neighborhood')])).toEqual([at('a', 'neighborhood')]);
    expect(finestPerPerson([at('a', 'neighborhood'), at('a', 'exact'), at('a', 'city')])).toEqual([at('a', 'exact')]);
  });

  test('à précision égale, le plus récent', () => {
    expect(finestPerPerson([at('a', 'city', '2026-12-15T10:00:00.000Z'), at('a', 'city', '2026-12-15T11:00:00.000Z')])).toEqual([at('a', 'city', '2026-12-15T11:00:00.000Z')]);
  });

  test('le même identifiant écrit dans une autre casse est la même personne', () => {
    expect(finestPerPerson([at('ABC', 'city'), at('abc', 'exact')])).toEqual([at('abc', 'exact')]);
  });

  test('les autres gardent leur place, dans l’ordre servi', () => {
    expect(finestPerPerson([at('a', 'city'), at('b', 'exact'), at('a', 'exact'), at('c', 'city')]).map((item) => `${item.userId}:${item.precision}`)).toEqual(['a:exact', 'b:exact', 'c:city']);
  });
});
