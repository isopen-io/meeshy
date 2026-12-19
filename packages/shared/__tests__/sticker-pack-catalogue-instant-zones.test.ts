/**
 * Les zones de texte des Instants du catalogue (#23796) : tirées du RELEVÉ des lignes de donnée
 * (`apps/web/public/stickers/catalogue/instants-lignes.json`, #23589), la description que l'iOS réécrit déjà,
 * posées sur la toile de 512 du sticker gardé.
 */
import { describe, expect, it } from 'vitest';
import { STICKER_LINE_HEIGHT, STICKER_PACK_LIMITS, STICKER_SLOT_PATTERN, fitStickerText, longestStickerText, stickerTextWidth, type StickerTextZone } from '../types/sticker-pack';
import type { CatalogueInstant, CatalogueInstantIndex, CatalogueInstantLine } from '../types/sticker-catalogue-instants';
import { catalogueInstantGauges, catalogueInstantZones, zonedCatalogueGauges, catalogueZoneSlot, parseCatalogueInstantIndex, zonedCatalogueInstants } from '../utils/sticker-catalogue-instants';
import type { StickerGauge } from '../types/sticker-gauge';
import { stickerZonePieceTexts } from '../types/sticker-zone-pieces';
import { STICKER_ZONE_SPLIT_LIMITS } from '../types/sticker-zone-split';

const SCALE = STICKER_PACK_LIMITS.canvas / 240;

const line = (overrides: Partial<CatalogueInstantLine> = {}): CatalogueInstantLine => ({
  slot: 'ligne.1',
  datum: 'texte',
  text: 'MONTRÉAL',
  part: null,
  up: true,
  font: 'quicksand-700',
  size: 15,
  x: 120,
  y: 80,
  w: 87,
  ls: 0.9,
  m: [1, 0, 0, 1, 0, 0],
  layers: [{ fill: '#ffffff', stroke: null, sw: 0, opacity: 1 }],
  pd: '18746ebf',
  ...overrides,
});

const instant = (lines: readonly CatalogueInstantLine[], extra: Partial<CatalogueInstant> = {}): CatalogueInstant => ({ src: 'abcdef12', freeze: [], lines, ...extra });

const index = (items: Readonly<Record<string, CatalogueInstant>>): CatalogueInstantIndex => ({
  v: 1,
  box: 240,
  fonts: { 'quicksand-700': { file: 'fonts/quicksand.ttf', weight: 700 }, bungee: { file: 'fonts/bungee.ttf', weight: null }, 'baloo2-800': { file: 'fonts/baloo2.ttf', weight: 800 } },
  items,
});

const zonesOf = (lines: readonly CatalogueInstantLine[], extra: Partial<CatalogueInstant> = {}): readonly StickerTextZone[] | null =>
  catalogueInstantZones(instant(lines, extra), index({}));

const only = (zones: readonly StickerTextZone[] | null): StickerTextZone => {
  expect(zones).not.toBeNull();
  expect(zones).toHaveLength(1);
  return (zones as readonly StickerTextZone[])[0] as StickerTextZone;
};

const centre = (zone: StickerTextZone) => ({ x: zone.box.x + zone.box.width / 2, y: zone.box.y + zone.box.height / 2 });

describe('une ligne du relevé devient une zone de la toile de 512', () => {
  it('la clé de la zone est l’emplacement du relevé sans son point, celui que le message iOS remplit déjà', () => {
    expect(catalogueZoneSlot('ligne.1')).toBe('ligne1');
    expect(STICKER_SLOT_PATTERN.test(catalogueZoneSlot('ligne.3'))).toBe(true);
    expect(only(zonesOf([line()])).slot).toBe('ligne1');
  });

  it('elle écrit à la taille du dessin, centrée sur la ligne, sa ligne de base à la place de celle du dessin', () => {
    const zone = only(zonesOf([line({ size: 15, x: 120, y: 80, w: 87 })]));
    expect(zone.maxFontSize).toBe(Math.round(15 * SCALE));
    expect(zone.align).toBe('center');
    expect(Math.abs(centre(zone).x - 120 * SCALE)).toBeLessThanOrEqual(1);
    const baseline = zone.box.y + (zone.box.height - zone.maxFontSize * STICKER_LINE_HEIGHT) / 2 + zone.maxFontSize * 0.92;
    expect(Math.abs(baseline - 80 * SCALE)).toBeLessThanOrEqual(1.5);
    expect(zone.box.width).toBeGreaterThanOrEqual(Math.floor(87 * SCALE));
  });

  it('elle garde son texte comme valeur par défaut, à sa taille entière : la mise en page partagée ne le rapetisse pas', () => {
    const zone = only(zonesOf([line()]));
    expect(zone.defaultText).toBe('MONTRÉAL');
    expect(fitStickerText(zone.defaultText, zone)?.fontSize).toBe(zone.maxFontSize);
    expect(fitStickerText(longestStickerText(zone), zone)).not.toBeNull();
    expect(zone.maxLength).toBeGreaterThanOrEqual(zone.defaultText.length);
  });

  it('elle prend l’encre de la ligne, la dernière couche peinte (le halo vient avant)', () => {
    const halo = { fill: '#ffffff', stroke: '#ffffff', sw: 3, opacity: 1 };
    const ink = { fill: '#1c1941', stroke: null, sw: 0, opacity: 1 };
    expect(only(zonesOf([line({ layers: [halo, ink] })])).color).toBe('#1C1941');
    expect(only(zonesOf([line({ layers: [{ fill: null, stroke: '#5b5bd6', sw: 1, opacity: 1 }] })])).color).toBe('#5B5BD6');
  });

  it('elle écrit dans la police du dessin, et la mesure avec ses chasses (#23530)', () => {
    const zone = only(zonesOf([line({ font: 'bungee', text: 'MONTRÉAL', w: 10 })]));
    expect(zone.font).toBe('bungee');
    expect(zone.box.width).toBeGreaterThanOrEqual(Math.floor(stickerTextWidth('MONTRÉAL', zone.maxFontSize, zone.weight, 'bungee')));
    expect(fitStickerText(zone.defaultText, zone)?.fontSize).toBe(zone.maxFontSize);
  });

  it('une police que la liste fermée ne porte pas laisse la zone dans la police système', () => {
    expect(only(zonesOf([line({ font: 'police-inconnue' })])).font).toBeUndefined();
  });

  it('sa graisse vient de la police du relevé : 800 et plus noire, 600 et plus grasse, une police à graisse unique grasse', () => {
    expect(only(zonesOf([line({ font: 'baloo2-800' })])).weight).toBe('black');
    expect(only(zonesOf([line({ font: 'quicksand-700' })])).weight).toBe('bold');
    expect(only(zonesOf([line({ font: 'bungee' })])).weight).toBe('bold');
  });

  it('son libellé dit la donnée de la ligne ; une donnée inconnue se lit « Texte »', () => {
    expect(only(zonesOf([line({ datum: 'heure', text: '07:15' })])).label).toBe('Heure');
    expect(only(zonesOf([line({ datum: 'lieu', text: 'Lyon' })])).label).toBe('Lieu');
    expect(only(zonesOf([line({ datum: 'inconnue' })])).label).toBe('Texte');
  });

  it('une ligne droite n’a pas d’inclinaison ; une ligne penchée garde la sienne, autour du centre de sa boîte', () => {
    expect(only(zonesOf([line()])).rotation).toBeUndefined();
    const angle = (-4 * Math.PI) / 180;
    const m = [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 30, 40] as const;
    const zone = only(zonesOf([line({ m, x: 100, y: 90 })]));
    expect(zone.rotation).toBe(-4);
    const cy = 90 - 0.32 * 15;
    const expected = { x: (m[0] * 100 + m[2] * cy + m[4]) * SCALE, y: (m[1] * 100 + m[3] * cy + m[5]) * SCALE };
    expect(Math.abs(centre(zone).x - expected.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(centre(zone).y - expected.y)).toBeLessThanOrEqual(1);
  });

  it('une transformation qui agrandit la ligne agrandit sa taille', () => {
    expect(only(zonesOf([line({ m: [2, 0, 0, 2, -120, -80], size: 15 })])).maxFontSize).toBe(Math.round(30 * SCALE));
  });

  it('trois lignes, trois zones, dans l’ordre des emplacements, sans chevauchement', () => {
    const zones = zonesOf([
      line({ slot: 'ligne.2', datum: 'meteo', text: 'il neige', y: 185, size: 16, w: 56, up: false }),
      line({ slot: null, datum: 'texte', text: 'RESSENTI', y: 30 }),
      line({ slot: 'ligne.1', y: 80 }),
      line({ slot: 'ligne.3', datum: 'temperature', text: '−8°', y: 140, size: 40, w: 70 }),
    ]);
    expect(zones?.map((zone) => zone.slot)).toEqual(['ligne1', 'ligne2', 'ligne3']);
  });
});

describe('deux lignes serrées se partagent la place qui les sépare', () => {
  const overlap = (a: StickerTextZone, b: StickerTextZone): boolean =>
    a.box.x < b.box.x + b.box.width && b.box.x < a.box.x + a.box.width && a.box.y < b.box.y + b.box.height && b.box.y < a.box.y + a.box.height;

  it('l’une sous l’autre : aucune ne déborde sur sa voisine, et chacune garde une taille qui tient dans sa hauteur', () => {
    const zones = zonesOf([line({ slot: 'ligne.1', text: 'Hiver à', y: 100, size: 24, up: false }), line({ slot: 'ligne.2', text: 'Montréal', y: 122, size: 24, up: false })]);
    expect(zones).toHaveLength(2);
    const [upper, lower] = zones as readonly [StickerTextZone, StickerTextZone];
    expect(overlap(upper, lower)).toBe(false);
    expect(upper.box.y + upper.box.height).toBeLessThanOrEqual(lower.box.y);
    zones?.forEach((zone) => {
      expect(zone.maxFontSize * STICKER_LINE_HEIGHT).toBeLessThanOrEqual(zone.box.height);
      expect(fitStickerText(zone.defaultText, zone)).not.toBeNull();
    });
  });

  it('une petite étiquette serrée contre une grande valeur garde le côté minimal que la valeur lui cède (#23531)', () => {
    const zones = zonesOf([
      line({ slot: 'ligne.1', text: 'PILE OU FACE', size: 12.5, x: 120, y: 96, w: 94 }),
      line({ slot: 'ligne.2', datum: 'jeu', text: 'Pile', size: 42, x: 120, y: 132, w: 71, font: 'baloo2-800', up: false }),
    ]);
    expect(zones).toHaveLength(2);
    const [label, value] = zones as readonly [StickerTextZone, StickerTextZone];
    expect(label.box.height).toBe(STICKER_PACK_LIMITS.minZoneEdge);
    expect(label.box.y + label.box.height).toBeLessThanOrEqual(value.box.y);
    expect(value.maxFontSize).toBeGreaterThan(70);
    zones?.forEach((zone) => expect(fitStickerText(zone.defaultText, zone)).not.toBeNull());
  });

  it('côte à côte : la frontière passe entre leurs centres', () => {
    const zones = zonesOf([line({ slot: 'ligne.1', text: 'Maison', x: 60, w: 90 }), line({ slot: 'ligne.2', text: '12 min', x: 150, w: 90 })]);
    expect(zones).toHaveLength(2);
    const [left, right] = zones as readonly [StickerTextZone, StickerTextZone];
    expect(left.box.x + left.box.width).toBeLessThanOrEqual(right.box.x);
  });
});

describe('une ligne étroite loge au moins sa propre longueur (#23531)', () => {
  it('une boîte d’une ligne loge autant de « M » que son texte a de lettres, à la plus petite taille', () => {
    const zone = only(zonesOf([line({ text: 'respire', size: 10, w: 35, up: false })]));
    expect(zone.maxLines).toBe(1);
    expect(zone.maxLength).toBeGreaterThanOrEqual('respire'.length);
    expect(zone.box.width).toBeGreaterThanOrEqual(stickerTextWidth(longestStickerText({ maxLength: 'respire'.length }), STICKER_PACK_LIMITS.minFontSize, zone.weight, zone.font));
  });
});

describe('une longue valeur se coupe en deux lignes quand la boîte les loge à la plus petite taille', () => {
  it('une grande ligne en admet deux, une petite une seule', () => {
    expect(only(zonesOf([line({ size: 15 })])).maxLines).toBe(2);
    expect(only(zonesOf([line({ size: 6 })])).maxLines).toBe(1);
  });
});

describe('un emplacement écrit en plusieurs lignes devient UNE zone à morceaux (#23531)', () => {
  const inside = (outer: StickerTextZone['box'], inner: StickerTextZone['box']): boolean =>
    inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

  it('un texte réparti : un morceau par ligne, dans l’ordre de ses parts, et la valeur entière par défaut', () => {
    const zone = only(
      zonesOf([
        line({ text: 'CAPTE ?', y: 112, size: 20, w: 80, flow: { index: 1, widths: [60, 80] } }),
        line({ text: 'ON SE', y: 90, size: 20, w: 60, flow: { index: 0, widths: [60, 80] } }),
      ]),
    );
    expect(zone.defaultText).toBe('ON SE CAPTE ?');
    expect(zone.split?.by).toBe('mots');
    expect(zone.split?.pieces).toHaveLength(2);
    const [upper, lower] = zone.split?.pieces ?? [];
    expect((upper?.box.y ?? 0) < (lower?.box.y ?? 0)).toBe(true);
    zone.split?.pieces.forEach((piece) => expect(inside(zone.box, piece.box)).toBe(true));
    expect(stickerZonePieceTexts(zone.split ?? { by: 'mots', pieces: [] }, zone.defaultText)).toEqual(['ON SE', 'CAPTE ?']);
  });

  it('les parts d’une valeur : les volets d’une horloge, chacun à sa place et à sa taille, plus grande qu’une zone s’il le faut', () => {
    const zone = only(
      zonesOf([
        line({ datum: 'heure', text: '12', x: 64, y: 140, size: 70, w: 60, font: 'bungee', part: { separator: ':', index: 0 } }),
        line({ datum: 'heure', text: '00', x: 176, y: 140, size: 60, w: 60, font: 'bungee', part: { separator: ':', index: 1 } }),
      ]),
    );
    expect(zone.defaultText).toBe('12:00');
    expect(zone.split).toMatchObject({ by: 'parts', separator: ':' });
    const sizes = zone.split?.pieces.map((piece) => piece.maxFontSize) ?? [];
    expect(sizes[0]).toBe(Math.min(STICKER_ZONE_SPLIT_LIMITS.maxFontSize, Math.round(70 * SCALE)));
    expect(sizes[0]).toBeGreaterThan(STICKER_PACK_LIMITS.maxFontSize);
    expect(zone.maxFontSize).toBeLessThanOrEqual(STICKER_PACK_LIMITS.maxFontSize);
    const [left, right] = zone.split?.pieces ?? [];
    expect((left?.box.x ?? 0) < (right?.box.x ?? 0)).toBe(true);
  });

  it('une heure dans la forme du dessin : chaque ligne garde son gabarit, et la zone l’heure du dessin', () => {
    const zone = only(
      zonesOf([
        line({ datum: 'heure', text: 'Déjà 02', y: 90, size: 20, w: 70, form: { template: 'Déjà {hh}', value: '02:13' } }),
        line({ datum: 'heure', text: 'h 13 ?!', y: 115, size: 20, w: 60, form: { template: 'h {mm} ?!', value: '02:13' } }),
      ]),
    );
    expect(zone.defaultText).toBe('02:13');
    expect(zone.split?.by).toBe('heure');
    expect(zone.split?.by === 'heure' ? zone.split.pieces.map((piece) => piece.template) : []).toEqual(['Déjà {hh}', 'h {mm} ?!']);
    expect(stickerZonePieceTexts(zone.split ?? { by: 'mots', pieces: [] }, '21:05')).toEqual(['Déjà 21', 'h 05 ?!']);
  });

  it('un client qui ignore les morceaux écrit la valeur entière dans la zone, qui la loge', () => {
    const zone = only(
      zonesOf([
        line({ text: 'Touche pas à', y: 90, size: 20, w: 110, up: false, flow: { index: 0, widths: [110, 90] } }),
        line({ text: 'mon frère', y: 112, size: 20, w: 90, up: false, flow: { index: 1, widths: [110, 90] } }),
      ]),
    );
    expect(zone.maxLines).toBe(2);
    expect(fitStickerText(zone.defaultText, zone)).not.toBeNull();
    expect(fitStickerText(longestStickerText(zone), zone)).not.toBeNull();
  });
});

describe('ce qu’une zone ne sait pas écrire laisse le dessin entier, sans zone', () => {
  it('un cadran à aiguilles ou un afficheur à segments', () => {
    expect(zonesOf([line()], { clock: { slot: 'ligne.2', text: '18:42', cx: 120, cy: 120, hands: [], cap: null } })).toBeNull();
    expect(zonesOf([line()], { display: { slot: 'ligne.2', text: '23:59', layers: [], digits: [] } })).toBeNull();
  });

  it('une part, un texte réparti ou une heure en gabarit qui manquent de leurs autres lignes', () => {
    expect(zonesOf([line({ part: { separator: ':', index: 0 } })])).toBeNull();
    expect(zonesOf([line({ flow: { index: 0, widths: [80, 60] } })])).toBeNull();
    expect(zonesOf([line({ datum: 'heure', text: 'Il est 16', form: { template: 'Il est {h}', value: '16:30' } })])).toBeNull();
  });

  it('une heure en toutes lettres : les mots d’une heure ne s’écrivent pas dans toutes les langues', () => {
    expect(
      zonesOf([
        line({ datum: 'heure', text: 'Sept heures', y: 80, form: { template: '{Heure} {heures}', value: '07:15' } }),
        line({ datum: 'heure', text: 'et quart', y: 110, form: { template: '{minutes}', value: '07:15' } }),
      ]),
    ).toBeNull();
  });

  it('un emplacement dessiné deux fois sans répartition, ou dont les lignes ne se répartissent pas pareil', () => {
    expect(zonesOf([line({ y: 60 }), line({ y: 120 })])).toBeNull();
    expect(zonesOf([line({ y: 60, flow: { index: 0, widths: [80, 60] } }), line({ y: 120, part: { separator: ':', index: 1 } })])).toBeNull();
    expect(zonesOf([line({ y: 60, flow: { index: 0, widths: [80, 60] } }), line({ y: 120, flow: { index: 0, widths: [80, 60] } })])).toBeNull();
  });

  it('des lignes d’un même emplacement à l’encre différente', () => {
    expect(
      zonesOf([
        line({ y: 60, text: 'ON SE', flow: { index: 0, widths: [80, 60] } }),
        line({ y: 120, text: 'CAPTE', flow: { index: 1, widths: [80, 60] }, layers: [{ fill: '#ff0000', stroke: null, sw: 0, opacity: 1 }] }),
      ]),
    ).toBeNull();
  });

  it('un dessin sans ligne de donnée', () => {
    expect(zonesOf([line({ slot: null })])).toBeNull();
  });

  it('deux lignes qui se recouvrent', () => {
    expect(zonesOf([line({ slot: 'ligne.1' }), line({ slot: 'ligne.2', x: 125 })])).toBeNull();
  });
});

describe('les Instants du catalogue qui écrivent par zones', () => {
  const items = {
    'instants.meteo-widget': instant([line()]),
    'instants.horloge': instant([line()], { clock: { slot: 'ligne.2', text: '18:42', cx: 120, cy: 120, hands: [], cap: null } }),
    'instants.sans-film': instant([line()]),
    'instants.sans-film-sans-donnee': instant([line()]),
    'calendrier.jour-lundi': instant([line({ datum: 'date', text: 'LUNDI' })]),
  };
  const films = { instants: { 'meteo-widget': 1, horloge: 1, 'sans-film-sans-donnee': 1 }, calendrier: { 'jour-lundi': 1 } };
  const blank = { instants: { 'meteo-widget': 1, horloge: 1, 'sans-film': 1 }, calendrier: { 'jour-lundi': 1 } };

  it('ceux qui ont un film du catalogue et un film sans donnée, hors des packs écrits en sept langues', () => {
    const zoned = zonedCatalogueInstants({ index: index(items), films, blank, written: new Map([['calendrier', ['fr', 'en']]]) });
    expect([...zoned.keys()]).toEqual(['instants.meteo-widget']);
    expect(zoned.get('instants.meteo-widget')?.map((zone) => zone.slot)).toEqual(['ligne1']);
  });

  /**
   * #24037 : un dessin d'un pack écrit qui ne porte AUCUN mot figé (le socle d'un pack moqueur) est le même dans
   * chaque langue. Son film sans donnée, tourné sur l'original, vaut pour toutes : il écrit par zones. Le même dessin
   * se lit à l'empreinte du SVG tourné, la première colonne de l'index des films, dans le rayon de chaque langue.
   */
  describe('dans un pack écrit, un dessin sans mot figé écrit par zones', () => {
    const written = new Map([['moqueurs', ['fr', 'en', 'ar']]]);
    const film = (source: string): readonly [string, number, string] => [source, 0, '0123456789abcdef'];
    const socle = { 'moqueurs.socle-mdr-texte': instant([line({ text: 'MDR !' })]) };
    const zonedWith = (shelves: Readonly<Record<string, Readonly<Record<string, unknown>>>>) =>
      [...zonedCatalogueInstants({ index: index(socle), films: shelves, blank: { moqueurs: { 'socle-mdr-texte': film('blank') } }, written }).keys()];

    it('le même dessin dans chaque langue : il écrit par zones', () => {
      const same = film('aaaa1111');
      expect(zonedWith({ moqueurs: { 'socle-mdr-texte': same }, 'moqueurs/en': { 'socle-mdr-texte': same }, 'moqueurs/ar': { 'socle-mdr-texte': same } })).toEqual(['moqueurs.socle-mdr-texte']);
    });

    it('un dessin qui change dans une langue garde son exemple : aucune zone', () => {
      expect(zonedWith({ moqueurs: { 'socle-mdr-texte': film('aaaa1111') }, 'moqueurs/en': { 'socle-mdr-texte': film('aaaa1111') }, 'moqueurs/ar': { 'socle-mdr-texte': film('bbbb2222') } })).toEqual([]);
    });

    it('une langue sans film n’est pas prouvée identique : aucune zone', () => {
      expect(zonedWith({ moqueurs: { 'socle-mdr-texte': film('aaaa1111') }, 'moqueurs/en': { 'socle-mdr-texte': film('aaaa1111') } })).toEqual([]);
    });

    it('une entrée de film illisible ne prouve rien : aucune zone', () => {
      expect(zonedWith({ moqueurs: { 'socle-mdr-texte': 1 }, 'moqueurs/en': { 'socle-mdr-texte': 1 }, 'moqueurs/ar': { 'socle-mdr-texte': 1 } })).toEqual([]);
    });
  });

  it('le relevé se lit au seuil : un fichier d’une autre forme arrête tout', () => {
    expect(parseCatalogueInstantIndex(index(items)).items['instants.meteo-widget']?.lines[0]?.slot).toBe('ligne.1');
    expect(() => parseCatalogueInstantIndex({ v: 2, box: 240, fonts: {}, items: {} })).toThrow(/instants-lignes/);
    expect(() => parseCatalogueInstantIndex({ v: 1, box: 240, fonts: {}, items: { 'a.b': { lines: [{ slot: 'ligne.1' }] } } })).toThrow(/instants-lignes/);
  });
});

describe('la jauge du relevé passe sur la toile de 512 (#23532)', () => {
  const gauge: StickerGauge = {
    slot: 'ligne.1',
    reading: 'pourcentage',
    min: 0,
    max: 100,
    floor: 0,
    ceil: 1,
    pieces: [{ kind: 'barre', x: 34, y: 120, width: 172, height: 16, radius: 8, floor: 16, paint: { color: '#0d9488' }, opacity: 1 }],
  };

  it('sous la clé de sa zone, sa matrice agrandie de 240 à 512, ses pièces inchangées', () => {
    const [moved] = catalogueInstantGauges(instant([line()], { gauge }), index({}), ['ligne1']);
    expect(moved?.slot).toBe('ligne1');
    expect(moved?.m).toEqual([SCALE, 0, 0, SCALE, 0, 0]);
    expect(moved?.pieces).toEqual(gauge.pieces);
  });

  it('une matrice de dessin se compose avec l’agrandissement', () => {
    const [moved] = catalogueInstantGauges(instant([line()], { gauge: { ...gauge, m: [0, 1, -1, 0, 10, 20] } }), index({}), ['ligne1']);
    expect(moved?.m).toEqual([0, SCALE, -SCALE, 0, 10 * SCALE, 20 * SCALE]);
  });

  it('une jauge sans zone pour la lire, ou illisible, ne passe pas', () => {
    expect(catalogueInstantGauges(instant([line()], { gauge }), index({}), ['ligne2'])).toEqual([]);
    expect(catalogueInstantGauges(instant([line()], { gauge: { ...gauge, min: 5, max: 1 } }), index({}), ['ligne1'])).toEqual([]);
    expect(catalogueInstantGauges(instant([line()]), index({}), ['ligne1'])).toEqual([]);
  });

  it('les jauges des dessins à zones, et un dessin dont la jauge se perdrait arrête tout', () => {
    const shelf = index({ 'instants.batterie-barre': instant([line()], { gauge }), 'instants.sans-jauge': instant([line()]) });
    const zones = (id: string) => [id, catalogueInstantZones(shelf.items[id] as CatalogueInstant, shelf) ?? []] as const;
    const gauges = zonedCatalogueGauges(shelf, new Map([zones('instants.batterie-barre'), zones('instants.sans-jauge')]));
    expect([...gauges.keys()]).toEqual(['instants.batterie-barre']);
    const lost = index({ 'instants.batterie-barre': instant([line()], { gauge: { ...gauge, slot: 'ligne.2' } }) });
    expect(() => zonedCatalogueGauges(lost, new Map([['instants.batterie-barre', catalogueInstantZones(lost.items['instants.batterie-barre'] as CatalogueInstant, lost) ?? []]]))).toThrow(/batterie-barre/);
  });
});
