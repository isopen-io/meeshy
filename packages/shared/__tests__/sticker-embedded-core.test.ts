import { describe, expect, it } from 'vitest';

import type { StickerCatalogueEntry, StickerMood } from '../types/sticker-catalogue';
import {
  STICKER_EMBEDDED_CORE_BUDGET_BYTES,
  isStickerEmbeddedCoreEligible,
  selectStickerEmbeddedCore,
  stickerEmbeddedCoreAssets,
  type StickerEmbeddedCoreCandidate,
} from '../utils/sticker-embedded-core';

const entry = (overrides: Partial<StickerCatalogueEntry> & Pick<StickerCatalogueEntry, 'id'>): StickerCatalogueEntry => ({
  f: 'meeshy-fait-main',
  t: 'titre',
  m: 'joie',
  c: 'categorie',
  r: 'svg',
  ...overrides,
});

const candidate = (id: string, mood: StickerMood, svg: number, film: number, pack = 'meeshy-fait-main'): StickerEmbeddedCoreCandidate => ({
  id,
  mood,
  pack,
  bytes: { svg, film },
});

describe('le budget du noyau embarqué', () => {
  it('vaut trois mégaoctets par forme', () => {
    expect(STICKER_EMBEDDED_CORE_BUDGET_BYTES).toBe(3 * 1024 * 1024);
  });
});

describe('ce qui peut entrer dans le noyau', () => {
  it('admet un dessin d’un pack validé', () => {
    expect(isStickerEmbeddedCoreEligible(entry({ id: 'fait-main.joie-yes' }))).toBe(true);
  });

  it('refuse un Mee, que les clients dessinent déjà sans fichier', () => {
    expect(isStickerEmbeddedCoreEligible(entry({ id: 'mee.mee-coucou', f: 'mee', r: 'mee' }))).toBe(false);
  });

  it('refuse un pack encore en aperçu', () => {
    expect(isStickerEmbeddedCoreEligible(entry({ id: 'kawaii.chat', f: 'meeshy-kawaii' }))).toBe(false);
  });

  it('refuse les archives', () => {
    expect(isStickerEmbeddedCoreEligible(entry({ id: 'v1.ancien', f: 'meeshy-v1' }))).toBe(false);
  });
});

describe('les fichiers qu’un sticker embarque', () => {
  it('un dessin d’une seule langue : une image et un film', () => {
    expect(stickerEmbeddedCoreAssets(entry({ id: 'fait-main.joie-yes' }))).toEqual({
      svg: ['svg/fait-main/joie-yes.svg'],
      film: ['films/fait-main/joie-yes.lottie'],
    });
  });

  it('un sticker écrit embarque toutes ses langues, l’original à la racine du dossier', () => {
    const assets = stickerEmbeddedCoreAssets(entry({ id: 'moqueurs.cheh-tag', f: 'meeshy-moqueurs' }));
    expect(assets.svg).toEqual([
      'svg/moqueurs/cheh-tag.svg',
      'svg/moqueurs/en/cheh-tag.svg',
      'svg/moqueurs/es/cheh-tag.svg',
      'svg/moqueurs/pt/cheh-tag.svg',
      'svg/moqueurs/de/cheh-tag.svg',
      'svg/moqueurs/it/cheh-tag.svg',
      'svg/moqueurs/ar/cheh-tag.svg',
    ]);
    expect(assets.film[1]).toBe('films/moqueurs/en/cheh-tag.lottie');
  });
});

describe('la sélection du noyau', () => {
  const none = { svg: 0, film: 0 };

  it('prend une humeur après l’autre, pour que chaque humeur serve dès le premier lancement', () => {
    const selection = selectStickerEmbeddedCore({
      candidates: [candidate('a.joie-1', 'joie', 10, 10), candidate('a.joie-2', 'joie', 10, 10), candidate('a.rire-1', 'rire', 10, 10)],
      fixed: none,
      budget: 20,
    });
    expect(selection.ids).toEqual(['a.joie-1', 'a.rire-1']);
  });

  it('alterne les packs au sein d’une humeur', () => {
    const selection = selectStickerEmbeddedCore({
      candidates: [
        candidate('a.1', 'joie', 1, 1, 'meeshy-fait-main'),
        candidate('a.2', 'joie', 1, 1, 'meeshy-fait-main'),
        candidate('b.1', 'joie', 1, 1, 'meeshy-moqueurs'),
      ],
      fixed: none,
      budget: 2,
    });
    expect(selection.ids).toEqual(['a.1', 'b.1']);
  });

  it('compte le budget par forme : un film trop lourd écarte le sticker même si son image tient', () => {
    const selection = selectStickerEmbeddedCore({
      candidates: [candidate('a.lourd', 'joie', 1, 50), candidate('a.leger', 'joie', 1, 1)],
      fixed: none,
      budget: 10,
    });
    expect(selection.ids).toEqual(['a.leger']);
    expect(selection.bytes).toEqual({ svg: 1, film: 1 });
  });

  it('compte les index fixes dans le budget', () => {
    const selection = selectStickerEmbeddedCore({
      candidates: [candidate('a.1', 'joie', 5, 5)],
      fixed: { svg: 8, film: 8 },
      budget: 10,
    });
    expect(selection.ids).toEqual([]);
    expect(selection.bytes).toEqual({ svg: 8, film: 8 });
  });

  it('ne dépasse jamais le budget, à un octet près', () => {
    const candidates = Array.from({ length: 40 }, (_, i) => candidate(`a.s${i}`, i % 2 === 0 ? 'joie' : 'rire', 7, 3));
    const selection = selectStickerEmbeddedCore({ candidates, fixed: { svg: 2, film: 2 }, budget: 100 });
    expect(selection.bytes.svg).toBeLessThanOrEqual(100);
    expect(selection.bytes.film).toBeLessThanOrEqual(100);
    expect(selection.ids).toHaveLength(14);
  });

  it('rend la même liste pour le même catalogue', () => {
    const input = {
      candidates: [candidate('a.1', 'rire', 1, 1), candidate('a.2', 'joie', 1, 1)],
      fixed: none,
      budget: 5,
    };
    expect(selectStickerEmbeddedCore(input)).toEqual(selectStickerEmbeddedCore(input));
    expect(selectStickerEmbeddedCore(input).ids).toEqual(['a.2', 'a.1']);
  });
});
