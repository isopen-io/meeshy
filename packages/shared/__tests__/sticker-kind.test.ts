import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  STICKER_INSTANT_DATA,
  STICKER_KINDS,
  stickerKindOf,
  type StickerCatalogueCore,
  type StickerCatalogueEntry,
} from '../types/sticker-catalogue';

const entry = (overrides: Partial<StickerCatalogueEntry> = {}): StickerCatalogueEntry => ({
  id: 'animes.coeur',
  f: 'meeshy-animes',
  t: 'Cœur',
  m: 'amour',
  c: 'coeurs',
  r: 'svg',
  ...overrides,
});

describe('le type d’un sticker', () => {
  it('les trois types sont normal, instant et duo', () => {
    expect(STICKER_KINDS).toEqual(['normal', 'instant', 'duo']);
  });

  it('un sticker sans donnée vivante ni moitié est normal', () => {
    expect(stickerKindOf(entry())).toBe('normal');
  });

  it('un sticker qui porte une donnée d’Instant est instant, quel que soit son pack', () => {
    expect(stickerKindOf(entry({ d: 'heure' }))).toBe('instant');
    expect(stickerKindOf(entry({ d: 'reference' }))).toBe('instant');
  });

  it('un sticker du pack des Instants est instant même sans donnée déclarée', () => {
    expect(stickerKindOf(entry({ f: 'meeshy-instants', id: 'instants.x' }))).toBe('instant');
  });

  it('une moitié ou une fusion de duo est duo', () => {
    expect(stickerKindOf(entry({ u: { key: 'calin', role: 'a' } }))).toBe('duo');
    expect(stickerKindOf(entry({ u: { key: 'calin', role: 'fusion' } }))).toBe('duo');
  });

  it('chaque entrée du catalogue servi a un type, et les trois types sont représentés', () => {
    const core = JSON.parse(
      readFileSync(join(__dirname, '../../../apps/web/public/stickers/catalogue/core.json'), 'utf8'),
    ) as StickerCatalogueCore;
    const kinds = new Set(core.stickers.map(stickerKindOf));
    expect([...kinds].sort()).toEqual(['duo', 'instant', 'normal']);
  });
});

describe('les données d’un Instant', () => {
  it('la référence interne et les pas rejoignent les données sans qu’aucune ne parte', () => {
    const before = ['heure', 'date', 'duree', 'distance', 'lieu', 'meteo', 'temperature', 'saison', 'batterie',
      'evenement', 'combinaison', 'appareil', 'musique', 'sante', 'jeu', 'texte'];
    before.forEach((value) => expect(STICKER_INSTANT_DATA).toContain(value));
    expect(STICKER_INSTANT_DATA).toContain('reference');
    expect(STICKER_INSTANT_DATA).toContain('pas');
  });

  it('chaque donnée d’Instant du catalogue servi est déclarée', () => {
    const core = JSON.parse(
      readFileSync(join(__dirname, '../../../apps/web/public/stickers/catalogue/core.json'), 'utf8'),
    ) as StickerCatalogueCore;
    core.stickers.forEach((sticker) => {
      if (sticker.d !== undefined) expect(STICKER_INSTANT_DATA).toContain(sticker.d);
    });
  });
});
