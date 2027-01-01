import { describe, it, expect } from 'vitest';
import {
  RELATION_LEVELS,
  RELATION_LEVEL_ATOM,
  compareRelationLevel,
  isRelationDrop,
  maxRelationLevel,
  minRelationLevel,
  parseRelationLevel,
  relationEntryDate,
  relationPairKey,
  relationSideOf,
  visibleRelationTransitions,
  type RelationLevel,
  type RelationTransition,
} from '../types/relation';

type CausedTransition = RelationTransition & { readonly cause?: 'auto-acquaintance' | 'explicit' | 'system' };

const caused = (
  actorId: string,
  from: RelationLevel,
  to: RelationLevel,
  iso: string,
  cause?: 'auto-acquaintance' | 'explicit' | 'system',
): CausedTransition => ({ actorId, from, to, at: new Date(iso), ...(cause ? { cause } : {}) });

const LOW = '5f0000000000000000000001';
const HIGH = '5f0000000000000000000002';

const transition = (overrides: Partial<RelationTransition> = {}): RelationTransition => ({
  actorId: LOW,
  from: 'PUBLIC',
  to: 'FRIEND',
  at: new Date('2026-10-31T10:00:00Z'),
  ...overrides,
});

describe('RELATION_LEVELS — l’échelle du lien (#13926)', () => {
  it('va de PUBLIC à BLOOD dans cet ordre, ATOM restant hors échelle', () => {
    expect([...RELATION_LEVELS]).toEqual(['PUBLIC', 'COMMUNITY', 'ACQUAINTANCE', 'FRIEND', 'CLOSE', 'BLOOD']);
    expect(RELATION_LEVEL_ATOM).toBe('ATOM');
    expect((RELATION_LEVELS as readonly string[]).includes(RELATION_LEVEL_ATOM)).toBe(false);
  });

  it('compare deux niveaux selon leur rang, pas selon l’alphabet', () => {
    expect(compareRelationLevel('BLOOD', 'CLOSE')).toBeGreaterThan(0);
    expect(compareRelationLevel('ACQUAINTANCE', 'FRIEND')).toBeLessThan(0);
    expect(compareRelationLevel('FRIEND', 'FRIEND')).toBe(0);
    expect(compareRelationLevel('COMMUNITY', 'CLOSE')).toBeLessThan(0);
  });

  it('rend le minimum et le maximum de deux niveaux (RG-01 : aucun accès à sens unique)', () => {
    expect(minRelationLevel('BLOOD', 'FRIEND')).toBe('FRIEND');
    expect(minRelationLevel('FRIEND', 'BLOOD')).toBe('FRIEND');
    expect(minRelationLevel('PUBLIC', 'BLOOD')).toBe('PUBLIC');
    expect(maxRelationLevel('CLOSE', 'FRIEND')).toBe('CLOSE');
  });

  it('relit une valeur stockée inconnue, absente ou réservée comme PUBLIC (fail-closed)', () => {
    expect(parseRelationLevel('CLOSE')).toBe('CLOSE');
    expect(parseRelationLevel('ATOM')).toBe('PUBLIC');
    expect(parseRelationLevel('friend')).toBe('PUBLIC');
    expect(parseRelationLevel(undefined)).toBe('PUBLIC');
    expect(parseRelationLevel(null)).toBe('PUBLIC');
    expect(parseRelationLevel(3)).toBe('PUBLIC');
  });
});

describe('relationPairKey — une ligne par paire non orientée', () => {
  it('range le plus petit identifiant en low, quel que soit l’ordre d’appel', () => {
    expect(relationPairKey(HIGH, LOW)).toEqual({ userLowId: LOW, userHighId: HIGH });
    expect(relationPairKey(LOW, HIGH)).toEqual({ userLowId: LOW, userHighId: HIGH });
  });

  it('refuse un lien d’une personne avec elle-même', () => {
    expect(() => relationPairKey(LOW, LOW)).toThrow();
  });

  it('dit de quel côté de la paire se tient une personne', () => {
    const pair = relationPairKey(HIGH, LOW);
    expect(relationSideOf(pair, LOW)).toBe('low');
    expect(relationSideOf(pair, HIGH)).toBe('high');
    expect(relationSideOf(pair, '5f0000000000000000000003')).toBeNull();
  });
});

describe('historique des passages — une baisse n’est jamais exposée', () => {
  it('reconnaît une baisse à ce que le niveau d’arrivée est inférieur', () => {
    expect(isRelationDrop(transition({ from: 'CLOSE', to: 'FRIEND' }))).toBe(true);
    expect(isRelationDrop(transition({ from: 'FRIEND', to: 'PUBLIC' }))).toBe(true);
    expect(isRelationDrop(transition({ from: 'FRIEND', to: 'CLOSE' }))).toBe(false);
  });

  it('ne sert que les montées, de la plus ancienne à la plus récente', () => {
    const served = visibleRelationTransitions([
      transition({ from: 'FRIEND', to: 'CLOSE', at: new Date('2026-12-01T00:00:00Z') }),
      transition({ from: 'CLOSE', to: 'FRIEND', at: new Date('2027-01-01T00:00:00Z') }),
      transition({ from: 'PUBLIC', to: 'FRIEND', at: new Date('2026-10-31T00:00:00Z') }),
    ]);
    expect(served.map((t) => `${t.from}>${t.to}`)).toEqual(['PUBLIC>FRIEND', 'FRIEND>CLOSE']);
  });

  it('ne laisse fuir aucun niveau inconnu : un passage illisible est écarté', () => {
    const served = visibleRelationTransitions([
      { ...transition(), to: 'MARTIAN' as unknown as RelationLevel },
    ]);
    expect(served).toEqual([]);
  });
});

describe('[audit #13926] l’historique servi ne trahit pas une baisse par sa discontinuité', () => {
  it('une baisse puis une remontée : la suite servie de chaque acteur reste continue (to précédent = from suivant)', () => {
    const served = visibleRelationTransitions([
      transition({ from: 'PUBLIC', to: 'FRIEND', at: new Date('2026-10-01T00:00:00Z') }),
      transition({ from: 'FRIEND', to: 'CLOSE', at: new Date('2026-11-01T00:00:00Z') }),
      transition({ from: 'CLOSE', to: 'ACQUAINTANCE', at: new Date('2026-12-01T00:00:00Z') }),
      transition({ from: 'ACQUAINTANCE', to: 'FRIEND', at: new Date('2027-01-01T00:00:00Z') }),
    ]);
    const breaks = served.slice(1).filter((t, i) => t.actorId === served[i].actorId && t.from !== served[i].to);
    expect(breaks).toEqual([]);
  });

  it('une remontée qui dépasse le plafond servi part de ce plafond, jamais du niveau d’après la baisse', () => {
    const served = visibleRelationTransitions([
      transition({ from: 'PUBLIC', to: 'FRIEND', at: new Date('2026-10-01T00:00:00Z') }),
      transition({ from: 'FRIEND', to: 'ACQUAINTANCE', at: new Date('2026-11-01T00:00:00Z') }),
      transition({ from: 'ACQUAINTANCE', to: 'CLOSE', at: new Date('2026-12-01T00:00:00Z') }),
      transition({ actorId: HIGH, from: 'PUBLIC', to: 'FRIEND', at: new Date('2026-10-01T00:00:00Z') }),
    ]);
    expect(served.map((t) => `${t.actorId === LOW ? 'low' : 'high'}:${t.from}>${t.to}`)).toEqual([
      'low:PUBLIC>FRIEND', 'high:PUBLIC>FRIEND', 'low:FRIEND>CLOSE',
    ]);
  });
});

describe('relationEntryDate — une baisse « system » redédate, une baisse volontaire conserve (#14607, N12)', () => {
  const birth = (iso: string) => [
    caused(LOW, 'PUBLIC', 'ACQUAINTANCE', iso, 'auto-acquaintance'),
    caused(HIGH, 'PUBLIC', 'ACQUAINTANCE', iso, 'auto-acquaintance'),
  ];
  const systemDrops = (iso: string) => [
    caused(LOW, 'ACQUAINTANCE', 'PUBLIC', iso, 'system'),
    caused(HIGH, 'ACQUAINTANCE', 'PUBLIC', iso, 'system'),
  ];

  it('baisse « system » puis remontée : la date rendue est la remontée, pas la première naissance', () => {
    const transitions = [
      ...birth('2026-10-01T10:00:00Z'),
      ...systemDrops('2026-10-02T10:00:00Z'),
      caused(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-03T10:00:00Z', 'auto-acquaintance'),
      caused(HIGH, 'PUBLIC', 'ACQUAINTANCE', '2026-10-04T10:00:00Z', 'auto-acquaintance'),
    ];
    expect(relationEntryDate(transitions, 'ACQUAINTANCE')).toEqual(new Date('2026-10-04T10:00:00Z'));
  });

  it('par acteur : seule la dernière baisse « system » de chaque acteur redédate, puis le plus tardif des deux', () => {
    const transitions = [
      caused(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z', 'auto-acquaintance'),
      caused(HIGH, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z', 'auto-acquaintance'),
      caused(LOW, 'ACQUAINTANCE', 'PUBLIC', '2026-10-02T10:00:00Z', 'system'),
      caused(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-03T10:00:00Z', 'auto-acquaintance'),
    ];
    expect(relationEntryDate(transitions, 'ACQUAINTANCE')).toEqual(new Date('2026-10-03T10:00:00Z'));
  });

  it('une remontée au-dessus du niveau compte aussi après une baisse « system »', () => {
    const transitions = [
      caused(LOW, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z', 'explicit'),
      caused(HIGH, 'PUBLIC', 'FRIEND', '2026-10-01T10:00:00Z', 'explicit'),
      caused(LOW, 'FRIEND', 'PUBLIC', '2026-10-02T10:00:00Z', 'system'),
      caused(HIGH, 'FRIEND', 'PUBLIC', '2026-10-02T10:00:00Z', 'system'),
      caused(LOW, 'PUBLIC', 'FRIEND', '2026-10-05T10:00:00Z', 'explicit'),
      caused(HIGH, 'PUBLIC', 'FRIEND', '2026-10-05T10:00:00Z', 'explicit'),
    ];
    expect(relationEntryDate(transitions, 'FRIEND')).toEqual(new Date('2026-10-05T10:00:00Z'));
  });

  it('baisse explicite puis remontée : la première naissance est conservée', () => {
    const transitions = [
      ...birth('2026-10-01T10:00:00Z'),
      caused(LOW, 'ACQUAINTANCE', 'PUBLIC', '2026-10-02T10:00:00Z', 'explicit'),
      caused(HIGH, 'ACQUAINTANCE', 'PUBLIC', '2026-10-02T10:00:00Z', 'explicit'),
      caused(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-03T10:00:00Z', 'auto-acquaintance'),
      caused(HIGH, 'PUBLIC', 'ACQUAINTANCE', '2026-10-03T10:00:00Z', 'auto-acquaintance'),
    ];
    expect(relationEntryDate(transitions, 'ACQUAINTANCE')).toEqual(new Date('2026-10-01T10:00:00Z'));
  });

  it('baisse sans cause (héritée) puis remontée : la première naissance est conservée, fail-closed', () => {
    const transitions = [
      caused(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z'),
      caused(HIGH, 'PUBLIC', 'ACQUAINTANCE', '2026-10-01T10:00:00Z'),
      caused(LOW, 'ACQUAINTANCE', 'PUBLIC', '2026-10-02T10:00:00Z'),
      caused(HIGH, 'ACQUAINTANCE', 'PUBLIC', '2026-10-02T10:00:00Z'),
      caused(LOW, 'PUBLIC', 'ACQUAINTANCE', '2026-10-03T10:00:00Z', 'auto-acquaintance'),
      caused(HIGH, 'PUBLIC', 'ACQUAINTANCE', '2026-10-03T10:00:00Z', 'auto-acquaintance'),
    ];
    expect(relationEntryDate(transitions, 'ACQUAINTANCE')).toEqual(new Date('2026-10-01T10:00:00Z'));
  });

  it('aucune remontée après la dernière baisse « system » : null, pas la première naissance', () => {
    const transitions = [...birth('2026-10-01T10:00:00Z'), ...systemDrops('2026-10-02T10:00:00Z')];
    expect(relationEntryDate(transitions, 'ACQUAINTANCE')).toBeNull();
  });
});
