/**
 * #14405 — borner `UserRelation.transitions` : ne garder que ce dont
 * `isRelationDrop` et les lecteurs de montées ont besoin. La fonction pure
 * `compactRelationTransitions(transitions, origin)` réduit l'historique à
 * l'écriture ; les lectures existantes doivent rendre le même résultat.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import {
  compactRelationTransitions,
  isAutomaticAcquaintance,
  wasEverAutomatic,
  type UserRelationRow,
} from '../../../../services/relations/userRelationWriter';
import {
  relationEntryDate,
  relationPairLevelEntries,
  visibleRelationTransitions,
  type RelationLevel,
  type RelationTransition,
} from '@meeshy/shared/types/relation';

const LOW = '5f0000000000000000000001';
const HIGH = '5f0000000000000000000002';
const at = (iso: string): Date => new Date(iso);

type Passage = {
  readonly actorId: string;
  readonly from: RelationLevel;
  readonly to: RelationLevel;
  readonly at?: Date | null;
  readonly cause?: string | null;
};

const passage = (actorId: string, from: RelationLevel, to: RelationLevel, iso: string, cause = 'explicit'): Passage => ({
  actorId, from, to, at: at(iso), cause,
});

const dated = (list: ReadonlyArray<Passage>): RelationTransition[] =>
  list.flatMap((t) => (t.at instanceof Date ? [{ actorId: t.actorId, from: t.from, to: t.to, at: t.at }] : []));

type CausedTransition = RelationTransition & { readonly cause?: 'auto-acquaintance' | 'explicit' | 'system' };

const datedWithCause = (list: ReadonlyArray<Passage>): CausedTransition[] =>
  list.flatMap((t) =>
    t.at instanceof Date && (t.cause === 'auto-acquaintance' || t.cause === 'explicit' || t.cause === 'system')
      ? [{ actorId: t.actorId, from: t.from, to: t.to, at: t.at, cause: t.cause }]
      : t.at instanceof Date
        ? [{ actorId: t.actorId, from: t.from, to: t.to, at: t.at }]
        : [],
  );

const rowOf = (transitions: ReadonlyArray<Passage>, origin: string, granted: RelationLevel = 'ACQUAINTANCE'): UserRelationRow => ({
  id: 'aa0000000000000000000099', userLowId: LOW, userHighId: HIGH,
  grantedByLow: granted, grantedByHigh: granted, origin, transitions,
});

describe('compactRelationTransitions — dernière baisse par acteur', () => {
  it('deux baisses du même acteur : seule la dernière est gardée, la première montée reste', () => {
    const input = [
      passage(LOW, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(HIGH, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(LOW, 'FRIEND', 'PUBLIC', '2026-10-02T10:00:00Z'),
      passage(LOW, 'PUBLIC', 'FRIEND', '2026-10-03T10:00:00Z'),
      passage(LOW, 'FRIEND', 'ACQUAINTANCE', '2026-10-04T10:00:00Z'),
    ];

    expect(compactRelationTransitions(input, 'request')).toEqual([
      passage(LOW, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(HIGH, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(LOW, 'FRIEND', 'ACQUAINTANCE', '2026-10-04T10:00:00Z'),
    ]);
  });

  it('montée, baisse, remontée : première montée vers chaque niveau et dernier passage sont gardés', () => {
    const input = [
      passage(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z'),
      passage(HIGH, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z'),
      passage(LOW, 'ACQUAINTANCE', 'FRIEND', '2026-10-02T10:00:00Z'),
      passage(HIGH, 'ACQUAINTANCE', 'FRIEND', '2026-10-02T10:00:00Z'),
      passage(LOW, 'FRIEND', 'PUBLIC', '2026-10-03T10:00:00Z'),
      passage(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-04T10:00:00Z'),
      passage(LOW, 'ACQUAINTANCE', 'FRIEND', '2026-10-05T10:00:00Z'),
    ];

    expect(compactRelationTransitions(input, 'request')).toEqual([
      passage(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z'),
      passage(HIGH, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z'),
      passage(LOW, 'ACQUAINTANCE', 'FRIEND', '2026-10-02T10:00:00Z'),
      passage(HIGH, 'ACQUAINTANCE', 'FRIEND', '2026-10-02T10:00:00Z'),
      passage(LOW, 'FRIEND', 'PUBLIC', '2026-10-03T10:00:00Z'),
      passage(LOW, 'ACQUAINTANCE', 'FRIEND', '2026-10-05T10:00:00Z'),
    ]);
  });

  it('huit allers-retours complets : ≤ 16 entrées au total, ≤ 8 par acteur, entrée inchangée', () => {
    const chain: ReadonlyArray<readonly [RelationLevel, RelationLevel]> = [
      ['PUBLIC', 'COMMUNITY'], ['COMMUNITY', 'ACQUAINTANCE'], ['ACQUAINTANCE', 'FRIEND'],
      ['FRIEND', 'CLOSE'], ['CLOSE', 'BLOOD'], ['BLOOD', 'PUBLIC'],
    ];
    let tick = 0;
    const input: Passage[] = [];
    for (let rep = 0; rep < 8; rep += 1) {
      for (const actorId of [LOW, HIGH]) {
        for (const [from, to] of chain) {
          input.push({ actorId, from, to, at: new Date(Date.UTC(2026, 9, 1) + tick * 3_600_000), cause: 'explicit' });
          tick += 1;
        }
      }
    }

    const compacted = compactRelationTransitions(input, 'request');

    expect(input).toHaveLength(96);
    expect(compacted).toHaveLength(12);
    expect(compacted.filter((t) => t.actorId === LOW)).toHaveLength(6);
    expect(compacted.filter((t) => t.actorId === HIGH)).toHaveLength(6);
    expect(compacted[0]).toEqual(input[0]);
    expect(compacted[compacted.length - 1]).toEqual(input[input.length - 1]);
    expect(compactRelationTransitions(compacted, 'request')).toEqual(compacted);
  });

  it('baisse depuis BLOOD : la plus récente baisse `from = BLOOD` est gardée même si une baisse plus basse suit', () => {
    const input = [
      passage(LOW, 'PUBLIC', 'BLOOD', '2026-10-01T10:00:00Z'),
      passage(HIGH, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(LOW, 'BLOOD', 'CLOSE', '2026-10-02T10:00:00Z'),
      passage(LOW, 'CLOSE', 'BLOOD', '2026-10-03T10:00:00Z'),
      passage(LOW, 'BLOOD', 'CLOSE', '2026-10-04T10:00:00Z'),
      passage(LOW, 'CLOSE', 'FRIEND', '2026-10-05T10:00:00Z'),
    ];

    const compacted = compactRelationTransitions(input, 'request');

    expect(compacted).toEqual([
      passage(LOW, 'PUBLIC', 'BLOOD', '2026-10-01T10:00:00Z'),
      passage(HIGH, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(LOW, 'BLOOD', 'CLOSE', '2026-10-04T10:00:00Z'),
      passage(LOW, 'CLOSE', 'FRIEND', '2026-10-05T10:00:00Z'),
    ]);
    expect(compacted.some((t) => t.from === 'BLOOD' && t.at?.getTime() === at('2026-10-04T10:00:00Z').getTime())).toBe(true);
  });

  it('baisse depuis BLOOD sans date : la baisse BLOOD datée est gardée, quel que soit l’ordre (lienSangDepuis exige une date)', () => {
    const undatedFirst: Passage[] = [
      passage(LOW, 'PUBLIC', 'BLOOD', '2026-10-01T10:00:00Z'),
      { actorId: LOW, from: 'BLOOD', to: 'CLOSE' },
      passage(LOW, 'CLOSE', 'BLOOD', '2026-10-02T10:00:00Z'),
      passage(LOW, 'BLOOD', 'CLOSE', '2026-10-03T10:00:00Z'),
      passage(LOW, 'CLOSE', 'FRIEND', '2026-10-04T10:00:00Z'),
    ];
    expect(compactRelationTransitions(undatedFirst, 'request')).toEqual([
      passage(LOW, 'PUBLIC', 'BLOOD', '2026-10-01T10:00:00Z'),
      { actorId: LOW, from: 'BLOOD', to: 'CLOSE', cause: 'explicit' },
      passage(LOW, 'BLOOD', 'CLOSE', '2026-10-03T10:00:00Z'),
      passage(LOW, 'CLOSE', 'FRIEND', '2026-10-04T10:00:00Z'),
    ]);

    const datedFirst: Passage[] = [
      passage(LOW, 'PUBLIC', 'BLOOD', '2026-10-01T10:00:00Z'),
      passage(LOW, 'BLOOD', 'CLOSE', '2026-10-02T10:00:00Z'),
      passage(LOW, 'CLOSE', 'BLOOD', '2026-10-03T10:00:00Z'),
      { actorId: LOW, from: 'BLOOD', to: 'CLOSE' },
      passage(LOW, 'CLOSE', 'FRIEND', '2026-10-04T10:00:00Z'),
    ];
    // La baisse sans date reste la dernière baisse générale (fail-closed) ;
    // la datée, seule preuve de Sang, est gardée en plus par la borne BLOOD.
    expect(compactRelationTransitions(datedFirst, 'request')).toEqual([
      passage(LOW, 'PUBLIC', 'BLOOD', '2026-10-01T10:00:00Z'),
      passage(LOW, 'BLOOD', 'CLOSE', '2026-10-02T10:00:00Z'),
      { actorId: LOW, from: 'BLOOD', to: 'CLOSE', cause: 'explicit' },
      passage(LOW, 'CLOSE', 'FRIEND', '2026-10-04T10:00:00Z'),
    ]);
  });

  it('baisse sans date : traitée comme la plus récente (fail-closed), la baisse datée qui suit dans le tableau est écartée', () => {
    const input: Passage[] = [
      passage(LOW, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      { actorId: LOW, from: 'FRIEND', to: 'PUBLIC' },
      passage(HIGH, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(LOW, 'PUBLIC', 'FRIEND', '2026-10-03T10:00:00Z'),
      passage(LOW, 'FRIEND', 'ACQUAINTANCE', '2026-10-04T10:00:00Z'),
      passage(LOW, 'ACQUAINTANCE', 'FRIEND', '2026-10-05T10:00:00Z'),
    ];

    const compacted = compactRelationTransitions(input, 'request');

    expect(compacted).toEqual([
      passage(LOW, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      { actorId: LOW, from: 'FRIEND', to: 'PUBLIC', cause: 'explicit' },
      passage(HIGH, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(LOW, 'ACQUAINTANCE', 'FRIEND', '2026-10-05T10:00:00Z'),
    ]);
    expect(compacted.some((t) => t.from === 'FRIEND' && t.to === 'ACQUAINTANCE')).toBe(false);
  });
});

describe('compactRelationTransitions — passages hérités sans cause', () => {
  const legacy: Passage[] = [
    { actorId: LOW, from: 'PUBLIC', to: 'ACQUAINTANCE', at: at('2026-10-01T10:00:00Z') },
    { actorId: HIGH, from: 'PUBLIC', to: 'ACQUAINTANCE', at: at('2026-10-01T10:00:00Z') },
    { actorId: LOW, from: 'ACQUAINTANCE', to: 'PUBLIC', at: at('2026-10-02T10:00:00Z') },
    { actorId: LOW, from: 'PUBLIC', to: 'ACQUAINTANCE', at: at('2026-10-03T10:00:00Z') },
  ];

  it('le verdict auto/explicite est tranché sur l’historique complet avant réduction', () => {
    expect(compactRelationTransitions(legacy, 'auto-acquaintance')).toEqual([
      { ...legacy[0], cause: 'auto-acquaintance' },
      { ...legacy[1], cause: 'auto-acquaintance' },
      { ...legacy[2], cause: 'explicit' },
      { ...legacy[3], cause: 'explicit' },
    ]);
  });

  it('isAutomaticAcquaintance / wasEverAutomatic ne changent pas après compaction', () => {
    const before = rowOf(legacy, 'auto-acquaintance');
    expect(isAutomaticAcquaintance(before)).toBe(false);
    expect(wasEverAutomatic(before)).toBe(true);

    const after = rowOf(compactRelationTransitions(legacy, 'auto-acquaintance'), 'auto-acquaintance');
    expect(isAutomaticAcquaintance(after)).toBe(false);
    expect(wasEverAutomatic(after)).toBe(true);
  });

  it('sans baisse, une ligne née automatique reste automatique ; une ligne née par demande ne le devient pas', () => {
    const rises = legacy.slice(0, 2);
    expect(compactRelationTransitions(rises, 'auto-acquaintance').map((t) => t.cause)).toEqual(['auto-acquaintance', 'auto-acquaintance']);
    expect(isAutomaticAcquaintance(rowOf(compactRelationTransitions(rises, 'auto-acquaintance'), 'auto-acquaintance'))).toBe(true);
    expect(compactRelationTransitions(rises, 'request').map((t) => t.cause)).toEqual(['explicit', 'explicit']);
    expect(isAutomaticAcquaintance(rowOf(compactRelationTransitions(rises, 'request'), 'request'))).toBe(false);
  });
});

describe('compactRelationTransitions — les lectures existantes ne changent pas', () => {
  it('montées visibles, relationEntryDate et « Notre histoire » sont identiques avant et après', () => {
    const input = [
      passage(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z'),
      passage(HIGH, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z'),
      passage(LOW, 'ACQUAINTANCE', 'FRIEND', '2026-10-02T10:00:00Z'),
      passage(HIGH, 'ACQUAINTANCE', 'FRIEND', '2026-10-02T10:00:00Z'),
      passage(LOW, 'FRIEND', 'CLOSE', '2026-10-03T10:00:00Z'),
      passage(HIGH, 'FRIEND', 'PUBLIC', '2026-10-03T10:00:00Z'),
      passage(LOW, 'CLOSE', 'PUBLIC', '2026-10-04T10:00:00Z'),
      passage(HIGH, 'PUBLIC', 'FRIEND', '2026-10-04T10:00:00Z'),
      passage(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-05T10:00:00Z'),
      passage(HIGH, 'FRIEND', 'CLOSE', '2026-10-05T10:00:00Z'),
      passage(LOW, 'ACQUAINTANCE', 'FRIEND', '2026-10-06T10:00:00Z'),
      passage(LOW, 'FRIEND', 'CLOSE', '2026-10-07T10:00:00Z'),
    ];
    const compacted = compactRelationTransitions(input, 'request');

    expect(visibleRelationTransitions(dated(compacted))).toEqual(visibleRelationTransitions(dated(input)));
    for (const level of ['ACQUAINTANCE', 'FRIEND', 'CLOSE'] as const) {
      expect(relationEntryDate(dated(compacted), level)).toEqual(relationEntryDate(dated(input), level));
    }
    expect(relationPairLevelEntries({ transitions: dated(compacted), effectiveLevel: 'CLOSE', actorIds: [LOW, HIGH] }))
      .toEqual(relationPairLevelEntries({ transitions: dated(input), effectiveLevel: 'CLOSE', actorIds: [LOW, HIGH] }));
  });

  it('historique vide et déjà compacté : rien ne bouge', () => {
    expect(compactRelationTransitions([], 'request')).toEqual([]);
    const already = [
      passage(LOW, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(HIGH, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z'),
      passage(LOW, 'FRIEND', 'PUBLIC', '2026-10-02T10:00:00Z'),
      passage(HIGH, 'FRIEND', 'PUBLIC', '2026-10-02T10:00:00Z'),
    ];
    expect(compactRelationTransitions(already, 'request')).toEqual(already);
  });
});

describe('compactRelationTransitions — une baisse « system » réinitialise les premières montées (#14607)', () => {
  it('baisse « system » + première remontée après elle gardées, « Connaissance depuis » identique avant et après', () => {
    const input = [
      passage(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z', 'auto-acquaintance'),
      passage(HIGH, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z', 'auto-acquaintance'),
      passage(LOW, 'ACQUAINTANCE', 'PUBLIC', '2026-10-02T10:00:00Z', 'system'),
      passage(HIGH, 'ACQUAINTANCE', 'PUBLIC', '2026-10-02T10:00:00Z', 'system'),
      passage(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-03T10:00:00Z', 'auto-acquaintance'),
      passage(HIGH, 'PUBLIC', 'ACQUAINTANCE', '2026-10-04T10:00:00Z', 'auto-acquaintance'),
      passage(LOW, 'ACQUAINTANCE', 'FRIEND', '2026-10-05T10:00:00Z', 'explicit'),
      passage(HIGH, 'ACQUAINTANCE', 'FRIEND', '2026-10-05T10:00:00Z', 'explicit'),
    ];

    const compacted = compactRelationTransitions(input, 'auto-acquaintance');

    expect(compacted).toEqual(input);
    expect(relationEntryDate(datedWithCause(input), 'ACQUAINTANCE')).toEqual(at('2026-10-04T10:00:00Z'));
    expect(relationEntryDate(datedWithCause(compacted), 'ACQUAINTANCE')).toEqual(at('2026-10-04T10:00:00Z'));
  });

  it('une baisse explicite ne réinitialise pas : la remontée vers un niveau déjà servi est écartée', () => {
    const input = [
      passage(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z', 'explicit'),
      passage(HIGH, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z', 'explicit'),
      passage(LOW, 'ACQUAINTANCE', 'PUBLIC', '2026-10-02T10:00:00Z', 'explicit'),
      passage(HIGH, 'ACQUAINTANCE', 'PUBLIC', '2026-10-02T10:00:00Z', 'explicit'),
      passage(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-03T10:00:00Z', 'explicit'),
      passage(HIGH, 'PUBLIC', 'ACQUAINTANCE', '2026-10-03T10:00:00Z', 'explicit'),
      passage(LOW, 'ACQUAINTANCE', 'FRIEND', '2026-10-04T10:00:00Z', 'explicit'),
      passage(HIGH, 'ACQUAINTANCE', 'FRIEND', '2026-10-04T10:00:00Z', 'explicit'),
    ];

    expect(compactRelationTransitions(input, 'request')).toEqual([
      passage(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z', 'explicit'),
      passage(HIGH, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z', 'explicit'),
      passage(LOW, 'ACQUAINTANCE', 'PUBLIC', '2026-10-02T10:00:00Z', 'explicit'),
      passage(HIGH, 'ACQUAINTANCE', 'PUBLIC', '2026-10-02T10:00:00Z', 'explicit'),
      passage(LOW, 'ACQUAINTANCE', 'FRIEND', '2026-10-04T10:00:00Z', 'explicit'),
      passage(HIGH, 'ACQUAINTANCE', 'FRIEND', '2026-10-04T10:00:00Z', 'explicit'),
    ]);
  });
});
