import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  STICKER_INSTANT_DATA,
  STICKER_KINDS,
  STICKER_LIVE_INSTANT_DATA,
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

  it('un Mee ou un Meo dont la donnée remplit un emplacement est instant : il capture une valeur du moment', () => {
    STICKER_LIVE_INSTANT_DATA.forEach((d) => {
      expect(stickerKindOf(entry({ f: 'mee', id: 'mee.x', r: 'mee', d }))).toBe('instant');
      expect(stickerKindOf(entry({ f: 'meo', id: 'meo.x', r: 'mee', d }))).toBe('instant');
    });
  });

  it('les données redessinées sont l’heure, le lieu, la météo et le message — les emplacements de Mee', () => {
    expect([...STICKER_LIVE_INSTANT_DATA]).toEqual(['heure', 'lieu', 'meteo', 'texte']);
  });

  it('un dessin du catalogue reste normal même s’il déclare une donnée : sa valeur est FIGÉE dans le dessin (#23432)', () => {
    expect(stickerKindOf(entry({ d: 'heure' }))).toBe('normal');
    expect(stickerKindOf(entry({ d: 'reference' }))).toBe('normal');
    expect(stickerKindOf(entry({ f: 'meeshy-instants', id: 'instants.x', d: 'combinaison' }))).toBe('normal');
    expect(stickerKindOf(entry({ f: 'meeshy-fait-main', id: 'fait-main.x', d: 'batterie' }))).toBe('normal');
  });

  it('un dessin sans donnée reste normal, même dans le pack des Instants : le pack ne fait pas le type', () => {
    expect(stickerKindOf(entry({ f: 'meeshy-instants', id: 'instants.x' }))).toBe('normal');
  });

  it('un Mee dont la donnée n’a aucun emplacement redessiné reste normal', () => {
    (['date', 'saison', 'batterie', 'appareil', 'jeu', 'evenement', 'combinaison'] as const).forEach((d) => {
      expect(stickerKindOf(entry({ f: 'mee', id: 'mee.x', r: 'mee', d }))).toBe('normal');
    });
  });

  it('une moitié ou une fusion de duo est duo', () => {
    expect(stickerKindOf(entry({ u: { key: 'calin', role: 'a' } }))).toBe('duo');
    expect(stickerKindOf(entry({ u: { key: 'calin', role: 'fusion' } }))).toBe('duo');
  });

  it('une moitié de duo qui porte aussi une donnée d’Instant reste duo : sa moitié ne vit qu’avec l’autre', () => {
    expect(stickerKindOf(entry({ d: 'heure', u: { key: 'decalage', role: 'a' } }))).toBe('duo');
    expect(stickerKindOf(entry({ f: 'meeshy-instants', u: { key: 'decalage', role: 'fusion' } }))).toBe('duo');
    expect(stickerKindOf(entry({ f: 'mee', r: 'mee', d: 'heure', u: { key: 'decalage', role: 'a' } }))).toBe('duo');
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
    const instants = core.stickers.filter((sticker) => stickerKindOf(sticker) === 'instant');
    expect(instants.every((sticker) => sticker.d !== undefined)).toBe(true);
    expect(instants.every((sticker) => sticker.r === 'mee')).toBe(true);
    expect(instants.length).toBeGreaterThan(0);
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

  it('la tension artérielle puis le moment de la journée rejoignent les données, en dernier : aucune ne change de rang (#23816, #23811)', () => {
    expect(STICKER_INSTANT_DATA.slice(-2)).toEqual(['tension', 'moment']);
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

  it('les données vivantes sont les mêmes des deux côtés, et aucun pack ne fait un type', () => {
    const live = swift.match(/var isLive: Bool \{[\s\S]*?case ([^:]+): true/)?.[1] ?? '';
    expect(live.split(',').map((name) => name.trim().replace(/^\./, ''))).toEqual([...STICKER_LIVE_INSTANT_DATA]);
    expect(swift).not.toContain('meeshy-instants');
    expect(swift).not.toContain('mee-et-meo');
  });

  it('la règle d’écriture est la même des deux côtés : seul un Mee écrit, et seulement ses données vivantes', () => {
    expect(swift).toContain('render == .mee && StickerInstantData(rawValue: instantData)?.isLive == true');
    expect(swift).toContain('return writesInstantData ? .instant : .normal');
  });
});
