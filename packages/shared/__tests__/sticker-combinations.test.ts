import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  STICKER_COMBINATION_REFUSALS,
  stickerCombinationTable,
  stickerCombinationsOfCatalogue,
  stickerFusionTemplateOf,
  stickerHalvesOf,
  stickerTemplatesCompleting,
  type StickerCombination,
} from '../utils/sticker-combinations';
import { awaitedStickerHalf, resolveStickerPairings, type StickerHalf, type StickerPairingMessage } from '../utils/sticker-pairing';

type TableVector = {
  readonly _label: string;
  readonly input: readonly StickerCombination[];
  readonly expected: {
    readonly admitted: readonly string[];
    readonly refused: readonly (readonly [string, string])[];
    readonly halves: Readonly<Record<string, readonly StickerHalf[]>>;
  };
};
type FusionVector = {
  readonly _label: string;
  readonly input: { readonly combinations: readonly StickerCombination[]; readonly key: string };
  readonly expected: string | null;
};
type CompletingVector = {
  readonly _label: string;
  readonly input: { readonly combinations: readonly StickerCombination[]; readonly complements: readonly StickerHalf[] };
  readonly expected: readonly string[];
};
type CatalogueVector = {
  readonly _label: string;
  readonly input: readonly { readonly id: string; readonly u?: { readonly key: string; readonly role: 'a' | 'b' | 'fusion' } }[];
  readonly expected: readonly StickerCombination[];
};

const VECTORS = JSON.parse(
  readFileSync(join(__dirname, '..', 'fixtures', 'sticker-combinations', 'sticker-combinations.vectors.json'), 'utf8'),
) as {
  readonly tables: readonly TableVector[];
  readonly fusions: readonly FusionVector[];
  readonly completing: readonly CompletingVector[];
  readonly catalogue: readonly CatalogueVector[];
};

describe('les vecteurs partagés (fixtures/sticker-combinations), que Swift rejoue', () => {
  it('existent, et couvrent chaque refus', () => {
    expect(VECTORS.tables.length).toBeGreaterThanOrEqual(12);
    expect(VECTORS.catalogue.length).toBeGreaterThanOrEqual(7);
    const reasons = new Set(VECTORS.tables.flatMap((vector) => vector.expected.refused.map(([, reason]) => reason)));
    expect([...reasons].sort()).toEqual([...STICKER_COMBINATION_REFUSALS].sort());
  });

  it.each(VECTORS.tables.map((vector) => [vector._label, vector] as const))('table : %s', (_label, vector) => {
    const table = stickerCombinationTable(vector.input);
    expect(table.combinations.map((combination) => combination.key)).toEqual(vector.expected.admitted);
    expect(table.refused.map(({ combination, reason }) => [combination.key, reason])).toEqual(vector.expected.refused);
    expect(Object.fromEntries(table.halves)).toEqual(vector.expected.halves);
  });

  it.each(VECTORS.fusions.map((vector) => [vector._label, vector] as const))('fusion : %s', (_label, vector) => {
    expect(stickerFusionTemplateOf(stickerCombinationTable(vector.input.combinations), vector.input.key)).toBe(vector.expected);
  });

  it.each(VECTORS.completing.map((vector) => [vector._label, vector] as const))('compléments : %s', (_label, vector) => {
    const table = stickerCombinationTable(vector.input.combinations);
    expect(stickerTemplatesCompleting(table, vector.input.complements)).toEqual(vector.expected);
  });

  it.each(VECTORS.catalogue.map((vector) => [vector._label, vector] as const))('catalogue : %s', (_label, vector) => {
    expect(stickerCombinationsOfCatalogue(vector.input)).toEqual(vector.expected);
  });
});

const CALIN: StickerCombination = {
  key: 'calin',
  a: 'cat.animes.duo-calin-a',
  b: 'cat.animes.duo-calin-b',
  fusion: 'cat.animes.duo-calin',
};
const TOPE: StickerCombination = { key: 'tope', a: 'cat.animes.duo-tope-a', b: 'cat.animes.duo-tope-b', fusion: 'cat.animes.duo-tope' };
const OURS_CALIN: StickerCombination = {
  key: 'ours.calin',
  a: CALIN.a,
  b: 'pack.ours.calin-ours',
  fusion: 'pack.ours.calin-entier',
};

describe('stickerCombinationsOfCatalogue', () => {
  const entry = (id: string, key: string, role: 'a' | 'b' | 'fusion') => ({ id, u: { key, role } });

  it('lit une combinaison dans les trois entrées qui la déclarent', () => {
    const entries = [
      entry('animes.duo-calin-a', 'calin', 'a'),
      { id: 'animes.arc-en-ciel' },
      entry('animes.duo-calin', 'calin', 'fusion'),
      entry('animes.duo-calin-b', 'calin', 'b'),
    ];
    expect(stickerCombinationsOfCatalogue(entries)).toEqual([CALIN]);
  });

  it('rend les combinaisons dans l’ordre où le catalogue les ouvre', () => {
    const entries = [
      entry('animes.duo-tope-a', 'tope', 'a'),
      entry('animes.duo-calin-a', 'calin', 'a'),
      entry('animes.duo-calin-b', 'calin', 'b'),
      entry('animes.duo-tope-b', 'tope', 'b'),
      entry('animes.duo-calin', 'calin', 'fusion'),
      entry('animes.duo-tope', 'tope', 'fusion'),
    ];
    expect(stickerCombinationsOfCatalogue(entries).map((combination) => combination.key)).toEqual(['tope', 'calin']);
  });

  it('ne compose rien d’un duo à qui il manque une moitié ou sa fusion', () => {
    expect(stickerCombinationsOfCatalogue([entry('animes.duo-calin-a', 'calin', 'a'), entry('animes.duo-calin-b', 'calin', 'b')])).toEqual([]);
    expect(stickerCombinationsOfCatalogue([entry('animes.duo-calin-a', 'calin', 'a'), entry('animes.duo-calin', 'calin', 'fusion')])).toEqual([]);
  });

  it('ne choisit pas entre deux stickers qui réclament le même rôle', () => {
    const entries = [
      entry('animes.duo-calin-a', 'calin', 'a'),
      entry('animes.autre-calin-a', 'calin', 'a'),
      entry('animes.duo-calin-b', 'calin', 'b'),
      entry('animes.duo-calin', 'calin', 'fusion'),
    ];
    expect(stickerCombinationsOfCatalogue(entries)).toEqual([]);
  });
});

describe('stickerCombinationTable', () => {
  it('dit de chaque sticker dans quelles combinaisons il entre', () => {
    const table = stickerCombinationTable([CALIN, TOPE]);
    expect(stickerHalvesOf(table, CALIN.a)).toEqual([{ key: 'calin', role: 'a' }]);
    expect(stickerHalvesOf(table, CALIN.b)).toEqual([{ key: 'calin', role: 'b' }]);
    expect(stickerHalvesOf(table, TOPE.b)).toEqual([{ key: 'tope', role: 'b' }]);
  });

  it('ne fait une moitié ni du sticker entier, ni d’un sticker ordinaire, ni d’un message sans sticker', () => {
    const table = stickerCombinationTable([CALIN]);
    expect(stickerHalvesOf(table, CALIN.fusion)).toEqual([]);
    expect(stickerHalvesOf(table, 'cat.animes.arc-en-ciel')).toEqual([]);
    expect(stickerHalvesOf(table, null)).toEqual([]);
    expect(stickerHalvesOf(table, undefined)).toEqual([]);
  });

  it('donne à une moitié existante une moitié de plus par combinaison qu’un créateur lui ajoute', () => {
    const table = stickerCombinationTable([CALIN, OURS_CALIN]);
    expect(stickerHalvesOf(table, CALIN.a)).toEqual([
      { key: 'calin', role: 'a' },
      { key: 'ours.calin', role: 'a' },
    ]);
    expect(stickerHalvesOf(table, OURS_CALIN.b)).toEqual([{ key: 'ours.calin', role: 'b' }]);
  });

  it('donne ses deux rôles à un sticker qui se combine avec lui-même', () => {
    const same: StickerCombination = { key: 'coeur-double', a: 'cat.animes.coeur', b: 'cat.animes.coeur', fusion: 'cat.animes.grand-coeur' };
    expect(stickerHalvesOf(stickerCombinationTable([same]), same.a)).toEqual([
      { key: 'coeur-double', role: 'a' },
      { key: 'coeur-double', role: 'b' },
    ]);
  });

  it('rend le sticker entier d’une combinaison, et rien pour une clé inconnue', () => {
    const table = stickerCombinationTable([CALIN, OURS_CALIN]);
    expect(stickerFusionTemplateOf(table, 'calin')).toBe(CALIN.fusion);
    expect(stickerFusionTemplateOf(table, 'ours.calin')).toBe(OURS_CALIN.fusion);
    expect(stickerFusionTemplateOf(table, 'lune')).toBeNull();
  });

  it('nomme les stickers qui complètent une moitié, sans doublon', () => {
    const table = stickerCombinationTable([CALIN, OURS_CALIN, TOPE]);
    const complements = [
      { key: 'calin', role: 'b' },
      { key: 'ours.calin', role: 'b' },
      { key: 'calin', role: 'b' },
      { key: 'lune', role: 'a' },
    ] as const;
    expect(stickerTemplatesCompleting(table, complements)).toEqual([CALIN.b, OURS_CALIN.b]);
  });
});

describe('stickerCombinationTable — ce qu’elle refuse, et pourquoi', () => {
  const refusalsOf = (combinations: readonly StickerCombination[]) =>
    stickerCombinationTable(combinations).refused.map(({ combination, reason }) => [combination.key, reason]);

  it('garde la première combinaison qui porte une clé', () => {
    const twice: StickerCombination = { ...TOPE, key: 'calin' };
    const table = stickerCombinationTable([CALIN, twice]);
    expect(table.combinations).toEqual([CALIN]);
    expect(refusalsOf([CALIN, twice])).toEqual([['calin', 'key-taken']]);
  });

  it('ne donne pas deux fusions aux deux mêmes stickers, dans un sens comme dans l’autre', () => {
    const again: StickerCombination = { key: 'ours.calin-bis', a: CALIN.a, b: CALIN.b, fusion: 'pack.ours.autre' };
    const reversed: StickerCombination = { key: 'ours.calin-ter', a: CALIN.b, b: CALIN.a, fusion: 'pack.ours.autre' };
    expect(refusalsOf([CALIN, again, reversed])).toEqual([
      ['ours.calin-bis', 'pair-taken'],
      ['ours.calin-ter', 'pair-taken'],
    ]);
  });

  it('refuse une fusion qui serait l’une de ses moitiés', () => {
    expect(refusalsOf([{ key: 'boucle', a: CALIN.a, b: CALIN.b, fusion: CALIN.a }])).toEqual([['boucle', 'fusion-is-a-half']]);
  });

  it('refuse une clé ou un sticker mal formés', () => {
    expect(refusalsOf([{ ...CALIN, key: 'Câlin' }])).toEqual([['Câlin', 'malformed']]);
    expect(refusalsOf([{ ...CALIN, key: 'a.b.c' }])).toEqual([['a.b.c', 'malformed']]);
    expect(refusalsOf([{ ...CALIN, b: '' }])).toEqual([['calin', 'malformed']]);
  });

  it('un refus ne retire rien aux combinaisons déjà admises', () => {
    const table = stickerCombinationTable([CALIN, { ...TOPE, key: 'calin' }, OURS_CALIN]);
    expect(table.combinations).toEqual([CALIN, OURS_CALIN]);
  });
});

describe('de la table à la conversation', () => {
  const table = stickerCombinationTable([CALIN, TOPE, OURS_CALIN]);
  const message = (id: string, senderId: string, templateId: string | null, replyToId: string | null = null): StickerPairingMessage => ({
    id,
    senderId,
    replyToId,
    halves: stickerHalvesOf(table, templateId),
  });

  it('la moitié d’un créateur complète une moitié existante, et c’est SA fusion qui s’affiche', () => {
    const pairings = resolveStickerPairings([message('m1', 'alice', CALIN.a), message('m2', 'bob', OURS_CALIN.b)]);
    const fusion = pairings[1];
    expect(fusion).toEqual({ kind: 'fusion', key: 'ours.calin', withId: 'm1', authorA: 'alice', authorB: 'bob' });
    expect(fusion?.kind === 'fusion' ? stickerFusionTemplateOf(table, fusion.key) : null).toBe(OURS_CALIN.fusion);
  });

  it('la moitié d’origine garde la fusion d’origine', () => {
    const pairings = resolveStickerPairings([message('m1', 'alice', CALIN.a), message('m2', 'bob', CALIN.b)]);
    expect(pairings[1]).toEqual({ kind: 'fusion', key: 'calin', withId: 'm1', authorA: 'alice', authorB: 'bob' });
  });

  it('propose en premier tous les stickers qui complètent la moitié reçue', () => {
    const awaited = awaitedStickerHalf([message('m1', 'alice', CALIN.a)], 'bob');
    expect(awaited?.messageId).toBe('m1');
    expect(stickerTemplatesCompleting(table, awaited?.complements ?? [])).toEqual([CALIN.b, OURS_CALIN.b]);
  });
});
