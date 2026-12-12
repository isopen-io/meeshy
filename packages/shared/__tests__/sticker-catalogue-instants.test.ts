import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  CATALOGUE_INSTANT_DIGIT_SEGMENTS,
  CATALOGUE_INSTANT_MIN_SCALE,
  CATALOGUE_INSTANT_SLACK,
  STICKER_CATALOGUE_INSTANTS_PATH,
  STICKER_CATALOGUE_INSTANTS_VERSION,
  STICKER_CATALOGUE_LINE_PREFIX,
  catalogueInstantFittedSize,
  catalogueInstantLineText,
  catalogueInstantClockRotations,
  catalogueInstantClockTime,
  catalogueInstantDisplayLit,
  catalogueInstantTimeTokens,
  catalogueInstantDrawn,
  catalogueInstantHandAngle,
  catalogueInstantNumber,
  catalogueInstantSlots,
  type CatalogueInstant,
  type CatalogueInstantClock,
  type CatalogueInstantDisplay,
  type CatalogueInstantScale,
  type CatalogueInstantLine,
} from '../types/sticker-catalogue-instants';

const line = (over: Partial<CatalogueInstantLine>): CatalogueInstantLine => ({
  slot: 'ligne.1',
  datum: 'texte',
  text: 'RÉVEIL',
  part: null,
  up: false,
  font: 'quicksand-700',
  size: 15,
  x: 120,
  y: 60,
  w: 50,
  ls: 0,
  m: [1, 0, 0, 1, 0, 0],
  layers: [{ fill: '#1c1941', stroke: null, sw: 0, opacity: 1 }],
  pd: '00000000',
  ...over,
});

const flip: CatalogueInstant = {
  src: '00000000',
  freeze: [],
  lines: [
    line({ slot: 'ligne.1', datum: 'heure', text: '12', part: { separator: ':', index: 0 } }),
    line({ slot: 'ligne.1', datum: 'heure', text: '00', part: { separator: ':', index: 1 } }),
    line({ slot: null, text: 'FLIP' }),
  ],
};

describe('un Instant du catalogue écrit sa donnée dans son style', () => {
  it('ses emplacements sont ceux de ses lignes, les volets d’une heure n’en font qu’un', () => {
    expect(catalogueInstantSlots(flip)).toEqual([{ slot: 'ligne.1', datum: 'heure', text: '12:00' }]);
  });

  it('une ligne écrit la valeur saisie, ou le texte du dessin quand rien n’est saisi', () => {
    expect(catalogueInstantLineText(line({}), { 'ligne.1': 'DEBOUT' })).toBe('DEBOUT');
    expect(catalogueInstantLineText(line({}), {})).toBe('RÉVEIL');
    expect(catalogueInstantLineText(line({}), { 'ligne.1': '   ' })).toBe('RÉVEIL');
  });

  it('un volet écrit SA partie de la valeur', () => {
    const [hours, minutes] = flip.lines;
    expect(catalogueInstantLineText(hours as CatalogueInstantLine, { 'ligne.1': '07:45' })).toBe('07');
    expect(catalogueInstantLineText(minutes as CatalogueInstantLine, { 'ligne.1': '07:45' })).toBe('45');
    expect(catalogueInstantLineText(minutes as CatalogueInstantLine, { 'ligne.1': '7' })).toBe('00');
  });

  it('une ligne écrite en capitales écrit la valeur saisie en capitales', () => {
    expect(catalogueInstantLineText(line({ text: 'RÉVISIONS', up: true }), { 'ligne.1': 'contrôle de maths' })).toBe('CONTRÔLE DE MATHS');
  });

  it('une ligne fixe garde son texte', () => {
    expect(catalogueInstantLineText(flip.lines[2] as CatalogueInstantLine, { 'ligne.1': 'x' })).toBe('FLIP');
  });

  it('la taille d’origine tient tant que la valeur a la place, puis rétrécit sans passer sous son plancher', () => {
    const l = line({ size: 60, w: 100 });
    expect(catalogueInstantFittedSize(l, 110)).toBe(60);
    expect(catalogueInstantFittedSize(l, 150)).toBeCloseTo(46, 5);
    expect(catalogueInstantFittedSize(l, 10_000)).toBeCloseTo(60 * CATALOGUE_INSTANT_MIN_SCALE, 5);
  });
});

const pile: CatalogueInstantScale = {
  datum: 'batterie',
  slot: 'ligne.1',
  steps: [
    { id: 'fait-main.batterie-pile-0', value: 1, text: '1%' },
    { id: 'fait-main.batterie-pile-1', value: 5, text: '5%' },
    { id: 'fait-main.batterie-pile-3', value: 35, text: '35 %' },
    { id: 'fait-main.batterie-pile-5', value: 87, text: '87 %' },
    { id: 'fait-main.batterie-pile-7', value: null, text: 'en charge' },
  ],
};
const thermo: CatalogueInstantScale = {
  datum: 'temperature',
  slot: 'ligne.1',
  steps: [
    { id: 'fait-main.temperature-thermo-0', value: -5, text: '-5°' },
    { id: 'fait-main.temperature-thermo-2', value: 12, text: '12°' },
    { id: 'fait-main.temperature-thermo-5', value: 38, text: '38°' },
  ],
};
const scaled = { scales: { 'fait-main.batterie-pile': pile, 'fait-main.temperature-thermo': thermo } };

describe('la valeur saisie choisit le dessin de son palier (#23608)', () => {
  it('une pile pleine à qui l’on écrit « 5 % » se dessine presque vide', () => {
    expect(catalogueInstantDrawn(scaled, 'fait-main.batterie-pile-5', { 'ligne.1': '5 %' })).toBe('fait-main.batterie-pile-1');
  });

  it('le palier est le plus proche, et à égalité le plus bas', () => {
    expect(catalogueInstantDrawn(scaled, 'fait-main.batterie-pile-0', { 'ligne.1': '70%' })).toBe('fait-main.batterie-pile-5');
    expect(catalogueInstantDrawn(scaled, 'fait-main.batterie-pile-0', { 'ligne.1': '20 %' })).toBe('fait-main.batterie-pile-1');
    expect(catalogueInstantDrawn(scaled, 'fait-main.batterie-pile-0', { 'ligne.1': '3%' })).toBe('fait-main.batterie-pile-0');
  });

  it('un thermomètre suit le signe de la température, avec le moins typographique', () => {
    expect(catalogueInstantDrawn(scaled, 'fait-main.temperature-thermo-5', { 'ligne.1': '−3°' })).toBe('fait-main.temperature-thermo-0');
    expect(catalogueInstantDrawn(scaled, 'fait-main.temperature-thermo-0', { 'ligne.1': '40 °C' })).toBe('fait-main.temperature-thermo-5');
  });

  it('un palier sans nombre se choisit par son texte', () => {
    expect(catalogueInstantDrawn(scaled, 'fait-main.batterie-pile-3', { 'ligne.1': 'En charge' })).toBe('fait-main.batterie-pile-7');
  });

  it('sans échelle, sans valeur ou avec une valeur qu’aucun palier ne dit, le dessin choisi reste', () => {
    expect(catalogueInstantDrawn(scaled, 'fait-main.batterie-pile-3', {})).toBe('fait-main.batterie-pile-3');
    expect(catalogueInstantDrawn(scaled, 'fait-main.batterie-pile-3', { 'ligne.1': '  ' })).toBe('fait-main.batterie-pile-3');
    expect(catalogueInstantDrawn(scaled, 'fait-main.batterie-pile-3', { 'ligne.1': 'presque à plat' })).toBe('fait-main.batterie-pile-3');
    expect(catalogueInstantDrawn(scaled, 'fait-main.combo-fiche-4', { 'ligne.1': '5 %' })).toBe('fait-main.combo-fiche-4');
    expect(catalogueInstantDrawn({}, 'fait-main.batterie-pile-5', { 'ligne.1': '5 %' })).toBe('fait-main.batterie-pile-5');
  });

  it('le nombre d’une valeur est celui qu’elle commence par écrire', () => {
    expect(catalogueInstantNumber('87 %')).toBe(87);
    expect(catalogueInstantNumber('−2°')).toBe(-2);
    expect(catalogueInstantNumber('- 4 °C')).toBe(-4);
    expect(catalogueInstantNumber('12,5 km')).toBe(12.5);
    expect(catalogueInstantNumber('en charge')).toBeNull();
  });

  it('chaque échelle publiée a au moins trois paliers dans le même emplacement, tous des dessins de l’index', () => {
    const published = JSON.parse(readFileSync(join(__dirname, '../../../apps/web/public', STICKER_CATALOGUE_INSTANTS_PATH), 'utf8')) as {
      items: Record<string, CatalogueInstant>;
      scales: Record<string, CatalogueInstantScale>;
    };
    const scales = Object.entries(published.scales);
    expect(scales.map(([family]) => family).sort()).toEqual(['fait-main.batterie-pile', 'fait-main.temperature-gros', 'fait-main.temperature-thermo']);
    const broken = scales.flatMap(([family, scale]) =>
      scale.steps
        .filter((step) => !catalogueInstantSlots(published.items[step.id] ?? { src: '', freeze: [], lines: [] }).some((s) => s.slot === scale.slot && s.datum === scale.datum))
        .map((step) => `${family} ${step.id}`),
    );
    expect(broken).toEqual([]);
  });
});

const cadran: CatalogueInstant = {
  src: '0',
  freeze: ['boil'],
  lines: [],
  clock: {
    slot: 'ligne.1',
    text: '18:42',
    cx: 120,
    cy: 120,
    hands: [
      { unit: 'heure', angle: 199.35, points: [[118.6, 109.8], [104, 158.4], [106.2, 159.3]], layers: [], pd: 'h' },
      { unit: 'minute', angle: 251.23, points: [[127.5, 114], [58.9, 139], [59.4, 140.6]], layers: [], pd: 'm' },
    ],
    cap: { r: 6.5, fill: '#1c1941' },
  },
};

describe('un cadran à aiguilles montre l’heure de son emplacement (#23606)', () => {
  const clock = cadran.clock as CatalogueInstantClock;

  it('le cadran est un emplacement de l’heure, après les lignes, avec l’heure du dessin', () => {
    expect(catalogueInstantSlots(cadran)).toEqual([{ slot: 'ligne.1', datum: 'heure', text: '18:42' }]);
  });

  it('les heures s’écrivent de plusieurs façons, et ce qui n’en est pas une n’est pas lu', () => {
    expect(catalogueInstantClockTime('19:53')).toEqual({ hours: 19, minutes: 53 });
    expect(catalogueInstantClockTime('7h15')).toEqual({ hours: 7, minutes: 15 });
    expect(catalogueInstantClockTime(' 19 h 53 ')).toEqual({ hours: 19, minutes: 53 });
    expect(catalogueInstantClockTime('20 h')).toEqual({ hours: 20, minutes: 0 });
    expect(catalogueInstantClockTime('25:00')).toBeNull();
    expect(catalogueInstantClockTime('bientôt')).toBeNull();
  });

  it('une heure écrite en 12 heures, comme la pré-remplit une locale américaine, se lit sur 24 heures (#23637)', () => {
    expect(catalogueInstantClockTime('7:53\u202FPM')).toEqual({ hours: 19, minutes: 53 });
    expect(catalogueInstantClockTime('7:53 pm')).toEqual({ hours: 19, minutes: 53 });
    expect(catalogueInstantClockTime('7:53 p.m.')).toEqual({ hours: 19, minutes: 53 });
    expect(catalogueInstantClockTime('12:05 AM')).toEqual({ hours: 0, minutes: 5 });
    expect(catalogueInstantClockTime('12:30 PM')).toEqual({ hours: 12, minutes: 30 });
    expect(catalogueInstantClockTime('13:00 PM')).toBeNull();
    expect(catalogueInstantClockTime('0:30 AM')).toBeNull();
  });

  it('à 19:53, l’aiguille des heures est presque sur 8, celle des minutes sur 53', () => {
    expect(catalogueInstantHandAngle('heure', { hours: 19, minutes: 53 })).toBeCloseTo(236.5);
    expect(catalogueInstantHandAngle('minute', { hours: 19, minutes: 53 })).toBe(318);
  });

  it('chaque aiguille tourne de l’écart entre l’heure visée et l’angle où le dessin la pose', () => {
    const [hour, minute] = catalogueInstantClockRotations(clock, '19:53');
    expect(hour).toBeCloseTo(236.5 - 199.35);
    expect(minute).toBeCloseTo(318 - 251.23);
  });

  it('sans heure lisible, les aiguilles restent où le dessin les pose', () => {
    expect(catalogueInstantClockRotations(clock, undefined)).toEqual([0, 0]);
    expect(catalogueInstantClockRotations(clock, 'midi pile')).toEqual([0, 0]);
  });

  it('les cadrans publiés ont deux aiguilles et montrent l’heure de leur titre', () => {
    const published = JSON.parse(readFileSync(join(__dirname, '../../../apps/web/public', STICKER_CATALOGUE_INSTANTS_PATH), 'utf8')) as {
      items: Record<string, CatalogueInstant>;
    };
    const clocks = Object.entries(published.items).flatMap(([id, item]) => (item.clock === undefined ? [] : [[id, item.clock] as const]));
    expect(clocks.map(([id]) => id).sort()).toEqual(['fait-main.heure-cadran-0', 'fait-main.heure-cadran-1', 'fait-main.heure-montre-8', 'fait-main.heure-montre-9']);
    const off = clocks.flatMap(([id, c]) =>
      catalogueInstantClockRotations(c, c.text)
        .filter((turn) => Math.abs(turn) > 8)
        .map((turn) => `${id} ${turn}`),
    );
    expect(off).toEqual([]);
  });
});

describe('un afficheur à segments allume les chiffres de l’heure de son emplacement (#23630)', () => {
  const segment = (pd: string | null) => ({ points: [[0, 0], [1, 0], [1, 1], [0, 1]] as const, pd });
  const display: CatalogueInstantDisplay = {
    slot: 'ligne.1',
    text: '23:59',
    layers: [{ fill: '#c6ff4d', stroke: '#c6ff4d', sw: 1, opacity: 1 }],
    digits: [0, 1, 2, 3].map(() => ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((_, at) => segment(at % 2 === 0 ? 'aaaaaaaa' : null))),
  };
  const segments = (...digits: string[]): readonly (readonly boolean[])[] => digits.map((lit) => ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((role) => lit.includes(role)));

  it('l’afficheur est un emplacement de l’heure, avec l’heure du dessin', () => {
    expect(catalogueInstantSlots({ src: '00000000', freeze: [], lines: [], display })).toEqual([{ slot: 'ligne.1', datum: 'heure', text: '23:59' }]);
  });

  it('19:53 allume, chiffre par chiffre, les segments de 1, 9, 5 et 3', () => {
    expect(catalogueInstantDisplayLit(display, '19:53')).toEqual(segments('bc', 'abcdfg', 'acdfg', 'abcdg'));
  });

  it('une heure à un chiffre garde son zéro, comme l’heure qui court', () => {
    expect(catalogueInstantDisplayLit(display, '7h05')).toEqual(segments('abcdef', 'abc', 'abcdef', 'acdfg'));
  });

  it('sans heure lisible, l’afficheur montre l’heure du dessin', () => {
    expect(catalogueInstantDisplayLit(display, undefined)).toEqual(segments('abdeg', 'abcdg', 'acdfg', 'abcdfg'));
    expect(catalogueInstantDisplayLit(display, 'bientôt')).toEqual(segments('abdeg', 'abcdg', 'acdfg', 'abcdfg'));
  });

  it('les afficheurs publiés ont quatre chiffres de sept segments, et les segments dessinés écrivent l’heure du titre', () => {
    const published = JSON.parse(readFileSync(join(__dirname, '../../../apps/web/public', STICKER_CATALOGUE_INSTANTS_PATH), 'utf8')) as {
      items: Record<string, CatalogueInstant>;
    };
    const displays = Object.entries(published.items).flatMap(([id, item]) => (item.display === undefined ? [] : [[id, item.display] as const]));
    expect(displays.map(([id]) => id).sort()).toEqual(['fait-main.heure-segments-4', 'fait-main.heure-segments-5']);
    displays.forEach(([id, shown]) => {
      expect(shown.digits.map((digit) => digit.length), id).toEqual([7, 7, 7, 7]);
      expect(shown.digits.map((digit) => digit.map((s) => s.pd !== null)), id).toEqual(catalogueInstantDisplayLit(shown, undefined));
    });
  });
});

describe('une heure s’écrit dans la FORME de son dessin : en toutes lettres, ou dans une phrase (#23607)', () => {
  const words = (time: string) => {
    const tokens = catalogueInstantTimeTokens(catalogueInstantClockTime(time) as { hours: number; minutes: number });
    return `${tokens.Heure} ${tokens.heures} ${tokens.minutes}`.replace(/\s+/g, ' ').trim();
  };

  it('les heures des dessins se disent comme le dessin les dit', () => {
    expect(words('18:45')).toBe('Dix-neuf heures moins le quart');
    expect(words('07:15')).toBe('Sept heures et quart');
    expect(words('00:00')).toBe('Minuit pile');
  });

  it('19:53 se dit « Dix-neuf heures cinquante-trois », comme sur la planche', () => {
    expect(words('19:53')).toBe('Dix-neuf heures cinquante-trois');
  });

  it('une heure et ses minutes au féminin, midi et demi, minuit moins le quart', () => {
    expect(words('01:21')).toBe('Une heure vingt et une');
    expect(words('21:30')).toBe('Vingt et une heures et demie');
    expect(words('12:30')).toBe('Midi et demi');
    expect(words('23:45')).toBe('Minuit moins le quart');
    expect(words('09:05')).toBe('Neuf heures cinq');
  });

  const postit = (template: string, text: string) => line({ slot: 'ligne.1', datum: 'heure', text, form: { template, value: '16:30' } });

  it('une ligne en forme écrit la valeur saisie dans son gabarit, et le dessin sans valeur', () => {
    expect(catalogueInstantLineText(postit('Il est {h}', 'Il est 16'), { 'ligne.1': '19:53' })).toBe('Il est 19');
    expect(catalogueInstantLineText(postit('h{mm}!', 'h30!'), { 'ligne.1': '7h05' })).toBe('h05!');
    expect(catalogueInstantLineText(postit('Déjà {hh}', 'Déjà 02'), { 'ligne.1': '7:05 PM' })).toBe('Déjà 19');
    expect(catalogueInstantLineText(postit('Déjà {hh}', 'Déjà 02'), { 'ligne.1': '2:13' })).toBe('Déjà 02');
    expect(catalogueInstantLineText(postit('Il est {h}', 'Il est 16'), {})).toBe('Il est 16');
    expect(catalogueInstantLineText(postit('Il est {h}', 'Il est 16'), { 'ligne.1': 'bientôt' })).toBe('Il est 16');
  });

  it('les lignes en forme d’une heure ne font qu’un emplacement, dont la valeur est l’heure du dessin', () => {
    const instant: CatalogueInstant = { src: '00000000', freeze: [], lines: [postit('Il est {h}', 'Il est 16'), postit('h{mm}!', 'h30!')] };
    expect(catalogueInstantSlots(instant)).toEqual([{ slot: 'ligne.1', datum: 'heure', text: '16:30' }]);
  });

  it('un mot d’heure absent laisse une ligne sans blanc de trop', () => {
    const minuit = line({ slot: 'ligne.1', datum: 'heure', text: 'Minuit', form: { template: '{Heure} {heures}', value: '00:00' } });
    expect(catalogueInstantLineText(minuit, { 'ligne.1': '00:10' })).toBe('Minuit');
    expect(catalogueInstantLineText(minuit, { 'ligne.1': '07:10' })).toBe('Sept heures');
  });
});

describe('le miroir Swift dit le même index et les mêmes règles', () => {
  const swift = readFileSync(join(__dirname, '../../MeeshySDK/Sources/MeeshySDK/Stickers/StickerCatalogueInstant.swift'), 'utf8');

  it('le chemin, la version, le préfixe des emplacements, le plancher et la marge', () => {
    expect(swift).toContain(`public static let path = "${STICKER_CATALOGUE_INSTANTS_PATH}"`);
    expect(swift).toContain(`public static let supportedVersion = ${STICKER_CATALOGUE_INSTANTS_VERSION}`);
    expect(swift).toContain(`public static let linePrefix = "${STICKER_CATALOGUE_LINE_PREFIX}"`);
    expect(swift).toContain(`public static let minScale = ${CATALOGUE_INSTANT_MIN_SCALE}`);
    expect(swift).toContain(`public static let slack = ${CATALOGUE_INSTANT_SLACK}`);
  });

  it('l’échelle est lue sous la clé que le relevé écrit, et choisit son palier par la même règle', () => {
    const scale = readFileSync(join(__dirname, '../../MeeshySDK/Sources/MeeshySDK/Stickers/StickerCatalogueInstantScale.swift'), 'utf8');
    expect(swift).toContain('let scales: [String: Lossy<StickerCatalogueInstantScale>]?');
    expect(swift).toContain('public func drawnTemplateId(_ templateId: String, slots: [String: String]) -> String');
    ['public let id: String', 'public let value: Double?', 'public let text: String', 'public let datum: String', 'public let slot: String'].forEach((field) =>
      expect(scale, field).toContain(field),
    );
    expect(scale).toContain('abs(candidate - number) < abs(kept - number)');
  });

  it('le cadran est lu sous les clés que le relevé écrit, et tourne ses aiguilles par la même règle', () => {
    const clock = readFileSync(join(__dirname, '../../MeeshySDK/Sources/MeeshySDK/Stickers/StickerCatalogueInstantClock.swift'), 'utf8');
    expect(swift).toContain('public let clock: StickerCatalogueInstantClock?');
    ['public let unit: Unit', 'public let angle: Double', 'public let points: [[Double]]', 'public let cx: Double', 'public let cy: Double', 'public let cap: StickerCatalogueInstantCap?', 'case heure, minute'].forEach((field) =>
      expect(clock, field).toContain(field),
    );
    expect(clock).toContain('case .minute: Double(time.minutes) * 6');
    expect(clock).toContain('case .heure: (Double(time.hours % 12) + Double(time.minutes) / 60) * 30');
    expect(clock).toContain('static func meridiem(in tail: Substring) -> (isPM: Bool, rest: Substring)?');
  });

  it('l’afficheur est lu sous les clés que le relevé écrit, et allume ses segments par la même table', () => {
    const shown = readFileSync(join(__dirname, '../../MeeshySDK/Sources/MeeshySDK/Stickers/StickerCatalogueInstantDisplay.swift'), 'utf8');
    expect(swift).toContain('public let display: StickerCatalogueInstantDisplay?');
    ['public let digits: [[StickerCatalogueInstantSegment]]', 'public let points: [[Double]]', 'public let pd: String?', 'public let layers: [StickerCatalogueInstantLayer]'].forEach((field) =>
      expect(shown, field).toContain(field),
    );
    expect(shown).toContain(`static let digitSegments = [${CATALOGUE_INSTANT_DIGIT_SEGMENTS.map((lit) => `"${lit}"`).join(', ')}]`);
  });

  it('la forme d’une ligne est lue sous la clé que le relevé écrit, et se dit avec les mêmes mots', () => {
    const form = readFileSync(join(__dirname, '../../MeeshySDK/Sources/MeeshySDK/Stickers/StickerCatalogueInstantForm.swift'), 'utf8');
    expect(swift).toContain('public let form: StickerCatalogueInstantForm?');
    ['public let template: String', 'public let value: String', '"moins le quart"', '"et quart"', '"pile"', '"minuit"', '"midi"', '"cinquante"'].forEach((field) => expect(form, field).toContain(field));
  });

  it('chaque champ d’une ligne est lu sous la clé que le relevé écrit', () => {
    ['up', 'x', 'y', 'w', 'ls', 'm', 'sw', 'src'].forEach((key) => expect(swift, key).toContain(`= "${key}"`));
  });
});
