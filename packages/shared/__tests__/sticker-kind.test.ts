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

  it('une moitié de duo qui porte aussi une donnée d’Instant reste duo : sa moitié ne vit qu’avec l’autre', () => {
    expect(stickerKindOf(entry({ d: 'heure', u: { key: 'decalage', role: 'a' } }))).toBe('duo');
    expect(stickerKindOf(entry({ f: 'meeshy-instants', u: { key: 'decalage', role: 'fusion' } }))).toBe('duo');
  });

  it('un Mee & Meo est UN sticker : normal, comme Mee seule ou Meo seul — seul un sticker qui se combine est duo', () => {
    expect(stickerKindOf(entry({ f: 'mee-et-meo', id: 'mee-et-meo.calin', r: 'mee' }))).toBe('normal');
    expect(stickerKindOf(entry({ f: 'mee', id: 'mee.coucou', r: 'mee' }))).toBe('normal');
    expect(stickerKindOf(entry({ f: 'meo', id: 'meo.coucou', r: 'mee' }))).toBe('normal');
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

describe('le miroir Swift ne peut pas diverger', () => {
  const swift = readFileSync(
    join(__dirname, '../../MeeshySDK/Sources/MeeshySDK/Stickers/StickerKind.swift'),
    'utf8',
  );
  const casesOf = (enumName: string): string[] => {
    const body = swift.match(new RegExp(`enum ${enumName}: String[^{]*\\{([\\s\\S]*?)\\n(?:\\}|\\n)`))?.[1] ?? '';
    return [...body.matchAll(/case ([^\n]+)/g)].flatMap((match) => match[1]!.split(',').map((name) => name.trim()));
  };

  it('StickerKind (Swift) porte exactement STICKER_KINDS, dans le même ordre', () => {
    expect(casesOf('StickerKind')).toEqual([...STICKER_KINDS]);
  });

  it('StickerInstantData (Swift) porte exactement STICKER_INSTANT_DATA, dans le même ordre', () => {
    expect(casesOf('StickerInstantData')).toEqual([...STICKER_INSTANT_DATA]);
  });

  it('le pack qui fait un instant est le même des deux côtés, et aucun pack ne fait un duo', () => {
    expect(swift).toContain('static let instants = "meeshy-instants"');
    expect(swift).not.toContain('mee-et-meo');
  });
});
