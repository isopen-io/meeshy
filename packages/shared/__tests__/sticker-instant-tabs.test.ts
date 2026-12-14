import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { STICKER_INSTANT_DATA, type StickerCatalogueCore } from '../types/sticker-catalogue';
import {
  STICKER_INSTANT_FIELDS,
  STICKER_INSTANT_PLATE_SLOTS,
  STICKER_INSTANT_TABS,
  stickerInstantCompanionOf,
  stickerInstantFieldOf,
  stickerInstantTabOf,
} from '../types/sticker-instant-tabs';

describe('la vue des Instants, rangée par donnée (#23220)', () => {
  it('les onglets sont l’heure, la date, le lieu, la distance, la météo, le niveau et le message', () => {
    expect([...STICKER_INSTANT_TABS]).toEqual(['heure', 'date', 'lieu', 'distance', 'meteo', 'niveau', 'texte']);
  });

  it('chaque donnée a un champ et un onglet ; une donnée sans champ à elle s’écrit en mots', () => {
    STICKER_INSTANT_DATA.forEach((datum) => {
      expect(STICKER_INSTANT_TABS).toContain(stickerInstantTabOf(datum));
      expect(STICKER_INSTANT_FIELDS).toContain(stickerInstantFieldOf(datum));
    });
    (['evenement', 'combinaison', 'musique', 'sante', 'jeu'] as const).forEach((datum) => {
      expect(stickerInstantFieldOf(datum)).toBe('texte');
      expect(stickerInstantTabOf(datum)).toBe('texte');
    });
  });

  it('les données de même sorte partagent leur onglet', () => {
    expect(stickerInstantTabOf('duree')).toBe('heure');
    expect(stickerInstantTabOf('saison')).toBe('date');
    expect(stickerInstantTabOf('temperature')).toBe('meteo');
    expect(stickerInstantTabOf('batterie')).toBe('niveau');
    expect(stickerInstantTabOf('pas')).toBe('niveau');
    expect(stickerInstantTabOf('reference')).toBe('texte');
  });

  it('le moment de la journée a son champ, prérempli, dans l’onglet de l’heure, l’heure en petit (#23811)', () => {
    expect(STICKER_INSTANT_FIELDS).toContain('moment');
    expect(stickerInstantFieldOf('moment')).toBe('moment');
    expect(stickerInstantTabOf('moment')).toBe('heure');
    expect(stickerInstantCompanionOf('moment')).toBe('heure');
  });

  it('la tension a son champ, saisi par l’auteur, dans l’onglet des niveaux, datée en petit (#23816)', () => {
    expect(STICKER_INSTANT_FIELDS).toContain('tension');
    expect(stickerInstantFieldOf('tension')).toBe('tension');
    expect(stickerInstantTabOf('tension')).toBe('niveau');
    expect(stickerInstantCompanionOf('tension')).toBe('date');
  });

  it('la plaque écrit en petit le compagnon de sa donnée ; un message n’en a pas', () => {
    expect(stickerInstantCompanionOf('heure')).toBe('date');
    expect(stickerInstantCompanionOf('meteo')).toBe('temperature');
    expect(stickerInstantCompanionOf('texte')).toBeUndefined();
    expect(stickerInstantCompanionOf('evenement')).toBeUndefined();
  });

  it('chaque onglet sert au moins un Instant du catalogue servi', () => {
    const core = JSON.parse(
      readFileSync(join(__dirname, '../../../apps/web/public/stickers/catalogue/core.json'), 'utf8'),
    ) as StickerCatalogueCore;
    const served = new Set(core.stickers.flatMap((sticker) => (sticker.d ? [stickerInstantTabOf(sticker.d)] : [])));
    expect([...served].sort()).toEqual([...STICKER_INSTANT_TABS].sort());
  });
});

describe('le miroir Swift des onglets ne peut pas diverger', () => {
  const swift = readFileSync(
    join(__dirname, '../../MeeshySDK/Sources/MeeshySDK/Stickers/StickerInstantTab.swift'),
    'utf8',
  );
  const kind = readFileSync(join(__dirname, '../../MeeshySDK/Sources/MeeshySDK/Stickers/StickerKind.swift'), 'utf8');

  const bodyOf = (marker: string, source = swift): string =>
    source.slice(source.indexOf(marker), source.indexOf('\n    }\n', source.indexOf(marker)));

  const casesTo = (body: string): Record<string, string> =>
    Object.fromEntries(
      [...body.matchAll(/case ([^:\n]+): \.?(\w+)/g)].flatMap((match) =>
        match[1]!.split(',').map((name) => [name.trim().replace(/^\./, ''), match[2]!]),
      ),
    );

  it('StickerInstantTab (Swift) porte exactement STICKER_INSTANT_TABS, dans le même ordre', () => {
    const body = swift.match(/enum StickerInstantTab: String[^{]*\{\s*case ([^\n]+)/)?.[1] ?? '';
    expect(body.split(',').map((name) => name.trim())).toEqual([...STICKER_INSTANT_TABS]);
  });

  it('les champs de la bande sont les mêmes des deux côtés, dans le même ordre', () => {
    const fields = kind.match(/static let fields: \[StickerInstantData\] = \[([\s\S]*?)\]/)?.[1] ?? '';
    expect(fields.split(',').map((name) => name.trim().replace(/^\./, '')).filter(Boolean)).toEqual([
      ...STICKER_INSTANT_FIELDS,
    ]);
  });

  it('chaque champ va dans le même onglet des deux côtés', () => {
    const swiftTabs = casesTo(bodyOf('var instantTab: StickerInstantTab'));
    STICKER_INSTANT_FIELDS.forEach((field) => expect(swiftTabs[field]).toBe(stickerInstantTabOf(field)));
  });

  it('chaque champ a le même compagnon des deux côtés', () => {
    const swiftCompanions = casesTo(bodyOf('var plateCompanion: StickerInstantData?'));
    STICKER_INSTANT_FIELDS.forEach((field) =>
      expect(swiftCompanions[field] === 'none' ? undefined : swiftCompanions[field]).toBe(
        stickerInstantCompanionOf(field),
      ),
    );
  });

  it('les emplacements de la plaque sont les mêmes des deux côtés', () => {
    STICKER_INSTANT_PLATE_SLOTS.forEach((slot) => expect(swift).toContain(`"${slot}"`));
  });
});
