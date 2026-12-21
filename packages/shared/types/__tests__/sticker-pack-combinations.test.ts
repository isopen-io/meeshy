import { describe, it, expect } from 'vitest';
import {
  STICKER_PACK_LIMITS,
  publishedStickerPackCombinations,
  storedStickerPackCombinations,
  validateStickerPackManifest,
} from '../sticker-pack';
import { stickerCombinationTable, stickerHalvesOf } from '../../utils/sticker-combinations';

const item = (key: string, over: Record<string, unknown> = {}) => ({
  key,
  title: `Sticker ${key}`,
  emoji: '🧸',
  kind: 'static',
  asset: `${key}.png`,
  ...over,
});

const trio = (key: string, over: Record<string, unknown> = {}) => ({ key, a: `${key}-a`, b: `${key}-b`, fusion: `${key}-entier`, ...over });

const zone = { slot: 'name', label: 'Prénom', box: { x: 56, y: 380, width: 400, height: 100 }, defaultText: 'Léa', maxLength: 12 };

const manifest = (over: Record<string, unknown> = {}) => ({
  slug: 'ours',
  name: 'Ours',
  description: 'Un ours qui ouvre les bras.',
  author: 'Studio Miel',
  items: [item('calin-a'), item('calin-b'), item('calin-entier', { kind: 'cinematic', asset: 'calin-entier.webp' })],
  combinations: [trio('calin')],
  ...over,
});

const codes = (input: unknown) => {
  const result = validateStickerPackManifest(input);
  return result.ok ? [] : result.problems.map((problem) => `${problem.path}:${problem.code}`);
};

describe('les combinaisons déclarées par un pack', () => {
  it('admet un trio dont les trois stickers sont dans le pack', () => {
    const result = validateStickerPackManifest(manifest());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifest.combinations).toEqual([{ key: 'calin', a: 'calin-a', b: 'calin-b', fusion: 'calin-entier' }]);
  });

  it('laisse un pack sans combinaison tel qu’il était : le champ est absent', () => {
    const result = validateStickerPackManifest(manifest({ combinations: undefined }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifest).not.toHaveProperty('combinations');
  });

  it('nomme le rôle qui désigne un sticker absent du pack', () => {
    expect(codes(manifest({ combinations: [trio('calin', { b: 'calin-ours' })] }))).toEqual(['combinations.0.b:combination-unknown-sticker']);
    expect(codes(manifest({ combinations: [trio('calin', { a: 'nulle-part', fusion: 'ailleurs' })] }))).toEqual([
      'combinations.0.a:combination-unknown-sticker',
      'combinations.0.fusion:combination-unknown-sticker',
    ]);
  });

  it('refuse le gabarit d’un sticker d’un autre pack ou du catalogue : un pack ne réunit que ses stickers', () => {
    expect(codes(manifest({ combinations: [trio('calin', { a: 'cat.animes.duo-calin-a' })] }))).toEqual(['combinations.0.a:invalid']);
    expect(codes(manifest({ combinations: [trio('calin', { a: 'pack.autre.calin-a' })] }))).toEqual(['combinations.0.a:invalid']);
  });

  it('refuse une fusion qui serait l’une de ses moitiés', () => {
    expect(codes(manifest({ combinations: [trio('calin', { fusion: 'calin-a' })] }))).toEqual(['combinations.0.fusion:combination-fusion-is-a-half']);
  });

  it('refuse une fusion Instant : personne ne l’envoie, donc personne n’écrit son texte', () => {
    const items = [item('calin-a'), item('calin-b'), item('calin-entier', { kind: 'instant', zones: [zone] })];
    expect(codes(manifest({ items }))).toEqual(['combinations.0.fusion:combination-fusion-instant']);
  });

  it('refuse une clé déclarée deux fois', () => {
    const items = [item('calin-a'), item('calin-b'), item('calin-entier'), item('tope-a'), item('tope-b'), item('tope-entier')];
    const second = { key: 'calin', a: 'tope-a', b: 'tope-b', fusion: 'tope-entier' };
    expect(codes(manifest({ items, combinations: [trio('calin'), second] }))).toEqual(['combinations.1.key:duplicate-combination-key']);
  });

  it('refuse deux stickers déjà réunis, dans un sens comme dans l’autre', () => {
    const items = [item('calin-a'), item('calin-b'), item('calin-entier'), item('autre-entier')];
    const reversed = { key: 'envers', a: 'calin-b', b: 'calin-a', fusion: 'autre-entier' };
    expect(codes(manifest({ items, combinations: [trio('calin'), reversed] }))).toEqual(['combinations.1:combination-pair-taken']);
  });

  it('admet un sticker qui tient les deux rôles : deux personnes envoient le même', () => {
    const items = [item('coeur'), item('grand-coeur'), item('bonjour')];
    expect(codes(manifest({ items, combinations: [{ key: 'coeurs', a: 'coeur', b: 'coeur', fusion: 'grand-coeur' }] }))).toEqual([]);
  });

  it('admet un sticker qui ouvre une combinaison et en complète une autre', () => {
    const items = [item('main'), item('poing'), item('tope'), item('check')];
    const combinations = [
      { key: 'tope', a: 'main', b: 'main', fusion: 'tope' },
      { key: 'check', a: 'main', b: 'poing', fusion: 'check' },
    ];
    expect(codes(manifest({ items, combinations }))).toEqual([]);
  });

  it('borne le nombre de combinaisons d’un pack', () => {
    const count = STICKER_PACK_LIMITS.maxCombinations + 1;
    const items = Array.from({ length: count }, (_, i) => [item(`k${i}-a`), item(`k${i}-b`), item(`k${i}-entier`)]).flat().slice(0, STICKER_PACK_LIMITS.maxItems);
    const combinations = Array.from({ length: count }, (_, i) => trio(`k${i}`));
    expect(codes(manifest({ items, combinations }))).toEqual(['combinations:invalid']);
  });
});

describe('les combinaisons publiées d’un pack', () => {
  it('préfixe la clé du nom du pack et nomme chaque sticker par son gabarit', () => {
    expect(publishedStickerPackCombinations('ours', [trio('calin')])).toEqual([
      { key: 'ours.calin', a: 'pack.ours.calin-a', b: 'pack.ours.calin-b', fusion: 'pack.ours.calin-entier' },
    ]);
  });

  it('entre telle quelle dans la table que lit la loi d’appariement', () => {
    const table = stickerCombinationTable(publishedStickerPackCombinations('ours', [trio('calin')]));
    expect(table.refused).toEqual([]);
    expect(stickerHalvesOf(table, 'pack.ours.calin-a')).toEqual([{ key: 'ours.calin', role: 'a' }]);
    expect(stickerHalvesOf(table, 'pack.ours.calin-b')).toEqual([{ key: 'ours.calin', role: 'b' }]);
    expect(stickerHalvesOf(table, 'pack.ours.calin-entier')).toEqual([]);
  });
});

describe('les combinaisons gardées avec un pack', () => {
  it('relit ce qui a été gardé', () => {
    expect(storedStickerPackCombinations([trio('calin')])).toEqual([{ key: 'calin', a: 'calin-a', b: 'calin-b', fusion: 'calin-entier' }]);
  });

  it('lit une colonne absente, nulle ou abîmée comme aucune combinaison', () => {
    expect(storedStickerPackCombinations(null)).toEqual([]);
    expect(storedStickerPackCombinations(undefined)).toEqual([]);
    expect(storedStickerPackCombinations('calin')).toEqual([]);
    expect(storedStickerPackCombinations([{ key: 'calin', a: 'calin-a' }])).toEqual([]);
  });
});
