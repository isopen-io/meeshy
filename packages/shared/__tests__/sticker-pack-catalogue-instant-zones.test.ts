/**
 * Les zones de texte des Instants du catalogue (#22816) : tirées de la recette de chaque ligne dessinée
 * (`apps/web/public/stickers/catalogue/instants.json`), posées sur la toile de 512 du sticker gardé.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STICKER_PACK_LIMITS, STICKER_SLOT_PATTERN, fitStickerText, longestStickerText, type StickerTextZone } from '../types/sticker-pack';
import { STICKER_INSTANT_FIELDS } from '../types/sticker-instant-tabs';
import {
  catalogueInstantErasedGroups,
  catalogueInstantZones,
  parseCatalogueInstants,
  type CatalogueInstantRecipe,
} from '../utils/sticker-catalogue-instants';

const CATALOGUE_INSTANTS_FILE = join(__dirname, '../../../apps/web/public/stickers/catalogue/instants.json');

const recipe = (overrides: Partial<CatalogueInstantRecipe> = {}): CatalogueInstantRecipe => ({
  type: 'meteo',
  vue: { x: 0, y: 0, cote: 240 },
  exemple: { top: 'MONTRÉAL', big: '−8°', small: 'il neige' },
  champs: [
    { t: 0, de: ['top'], font: 'cap', size: 15, x: 88, cy: 74, maxW: 114, anchor: 'start', couleur: '#FFFFFF' },
    { t: 1, de: ['big'], font: 'baloo', size: 60, x: 120, cy: 129, maxW: 170, kind: 'lignes', two: 0.6, couleur: '#FFFFFF' },
    { t: 2, de: ['small'], font: 'cap', size: 16.5, x: 120, cy: 179, maxW: 168, couleur: '#1C1941' },
  ],
  ecrit: { big: 'temperature', small: 'meteo', top: 'lieu' },
  ...overrides,
});

const overlaps = (a: StickerTextZone, b: StickerTextZone): boolean =>
  a.box.x < b.box.x + b.box.width && b.box.x < a.box.x + a.box.width && a.box.y < b.box.y + b.box.height && b.box.y < a.box.y + a.box.height;

describe('une ligne écrite par la bande devient une zone de la toile de 512', () => {
  it('la clé de la zone est le champ de la bande, dans l’ordre des lignes', () => {
    expect(catalogueInstantZones(recipe()).map((zone) => zone.slot)).toEqual(['lieu', 'temperature', 'meteo']);
  });

  it('la boîte reprend la ligne dessinée, mise à l’échelle de la toile : une ancre de début part de son x', () => {
    const [top] = catalogueInstantZones(recipe());
    expect(top).toMatchObject({
      label: 'Lieu',
      defaultText: 'MONTRÉAL',
      align: 'start',
      weight: 'bold',
      color: '#FFFFFF',
      maxLines: 1,
      minFontSize: 14,
      maxFontSize: 32,
      box: { x: 188, width: 243 },
    });
    expect((top?.box.y ?? 0) + (top?.box.height ?? 0) / 2).toBeCloseTo((74 * 512) / 240, 0);
  });

  it('une ligne centrée se centre sur son x ; une ligne qui passe sur deux lignes en admet deux', () => {
    const [, big] = catalogueInstantZones(recipe());
    expect(big).toMatchObject({ align: 'center', weight: 'black', maxLines: 2, maxFontSize: 96 });
    expect(Math.abs((big?.box.x ?? 0) + (big?.box.width ?? 0) / 2 - 256)).toBeLessThanOrEqual(1);
    const [place] = catalogueInstantZones(recipe({ ecrit: { big: 'lieu' } }));
    expect(fitStickerText('Villeneuve-lès-Avignon en Provence', place as StickerTextZone)?.lines).toHaveLength(2);
  });

  it('le texte par défaut est celui de l’exemple, composé comme la ligne le compose', () => {
    const composed = recipe({
      exemple: { top: 'pile', big: '12 %', small: 'bientôt' },
      champs: [{ t: 0, de: ['big', 'small'], sep: ' · ', font: 'baloo', size: 30, x: 120, cy: 120, maxW: 200, couleur: '#1C1941' }],
      ecrit: { big: 'batterie', small: 'batterie' },
    });
    expect(catalogueInstantZones(composed).map((zone) => zone.defaultText)).toEqual(['12 % · bientôt']);
  });

  it('une ligne qui mêle une donnée écrite et un texte figé reste dessinée : ni zone, ni effacement', () => {
    const mixed = recipe({
      exemple: { top: 'ON VA OÙ ?', small: '12 votes' },
      champs: [{ t: 0, de: ['top', 'small'], sep: ' · ', font: 'cap', size: 13, x: 120, cy: 190, maxW: 160, couleur: '#1C1941' }],
      ecrit: { top: 'texte' },
    });
    expect({ zones: catalogueInstantZones(mixed), erased: catalogueInstantErasedGroups(mixed) }).toEqual({ zones: [], erased: [] });
  });

  it('une ligne qu’une donnée rendrait fausse s’efface sans zone ; chaque ligne écrite s’efface du film publié', () => {
    const place = recipe({
      type: 'lieu',
      exemple: { top: '75011', big: 'Rue Oberkampf', small: 'je suis ici' },
      champs: [
        { t: 0, de: ['top'], font: 'bebas', size: 17, x: 120, cy: 93, maxW: 150, couleur: '#1C1941' },
        { t: 1, de: ['big'], font: 'bebas', size: 46, x: 120, cy: 123, maxW: 160, kind: 'lignes', two: 0.6, couleur: '#1C1941' },
        { t: 2, de: ['small'], font: 'cap', size: 13, x: 120, cy: 152, maxW: 160, couleur: '#1C1941' },
      ],
      ecrit: { big: 'lieu', top: null },
    });
    expect({ slots: catalogueInstantZones(place).map((zone) => zone.slot), erased: catalogueInstantErasedGroups(place) }).toEqual({ slots: ['lieu'], erased: ['t:0', 't:1'] });
  });

  it('une boîte de vue décalée se ramène à l’origine de la toile', () => {
    const shifted = recipe({ vue: { x: -20, y: 0, cote: 280 } });
    const [top] = catalogueInstantZones(shifted);
    expect(top?.box.x).toBe(Math.round(((88 + 20) * 512) / 280));
  });
});

describe('les Instants du catalogue, tels que le dépôt les porte', () => {
  const instants = parseCatalogueInstants(JSON.parse(readFileSync(CATALOGUE_INSTANTS_FILE, 'utf8')) as unknown);
  const zoned = [...instants].map(([id, entry]) => ({ id, zones: catalogueInstantZones(entry), erased: catalogueInstantErasedGroups(entry) }));

  it('le fichier se lit, et la plupart de ses Instants écrivent au moins une zone', () => {
    expect(instants.size).toBeGreaterThanOrEqual(60);
    expect(zoned.filter(({ zones }) => zones.length > 0).length).toBeGreaterThanOrEqual(60);
  });

  it('chaque zone est un champ de la bande, sous une clé que la passerelle admet, au plus trois par item, sans doublon', () => {
    for (const { id, zones } of zoned) {
      const slots = zones.map((zone) => zone.slot);
      expect({ id, count: zones.length <= STICKER_PACK_LIMITS.maxZones, unique: new Set(slots).size === slots.length }).toEqual({ id, count: true, unique: true });
      for (const slot of slots) expect({ id, slot, known: (STICKER_INSTANT_FIELDS as readonly string[]).includes(slot), shaped: STICKER_SLOT_PATTERN.test(slot) }).toEqual({ id, slot, known: true, shaped: true });
    }
  });

  it('chaque zone loge son texte par défaut et le plus long texte admis, dans la toile, sans chevaucher sa voisine', () => {
    for (const { id, zones } of zoned) {
      for (const zone of zones) {
        expect({
          id,
          slot: zone.slot,
          inside: zone.box.x >= 0 && zone.box.y >= 0 && zone.box.x + zone.box.width <= 512 && zone.box.y + zone.box.height <= 512,
          edges: zone.box.width >= STICKER_PACK_LIMITS.minZoneEdge && zone.box.height >= STICKER_PACK_LIMITS.minZoneEdge,
          defaultFits: zone.defaultText.length <= zone.maxLength && fitStickerText(zone.defaultText, zone) !== null,
          longestFits: fitStickerText(longestStickerText(zone), zone) !== null,
        }).toEqual({ id, slot: zone.slot, inside: true, edges: true, defaultFits: true, longestFits: true });
      }
      const crossing = zones.flatMap((zone, i) => zones.slice(0, i).filter((other) => overlaps(zone, other)).map((other) => `${other.slot}/${zone.slot}`));
      expect({ id, crossing }).toEqual({ id, crossing: [] });
    }
  });

  it('une zone admet au moins la longueur d’une valeur ordinaire de son champ', () => {
    const ordinary: Readonly<Record<string, number>> = { heure: 5, batterie: 5, temperature: 5, duree: 6, distance: 7, pas: 6, saison: 9, meteo: 10, lieu: 12, texte: 12 };
    for (const { id, zones } of zoned) {
      for (const zone of zones) expect({ id, slot: zone.slot, enough: zone.maxLength >= (ordinary[zone.slot] ?? 1) }).toEqual({ id, slot: zone.slot, enough: true });
    }
  });
});
