import { describe, expect, test } from 'bun:test';

import { assembleGabaritExport, parseLanguageExport, type LanguageExport } from './assemble';
import { GABARIT_LANGUAGES } from './export-index';

const PLAIN = 'a'.repeat(64);
const zone = { slot: 'placeName', box: { x: 10, y: 10, width: 80, height: 20 }, fontSize: 14, maxLines: 1, maxLength: 30, defaultText: 'Le Marais', color: '#111111', weight: 'bold', align: 'start' } as const;
const template = (id: string, lang: string, overrides: Partial<LanguageExport['templates'][number]> = {}) => ({
  id,
  family: id.split('.')[0] ?? '',
  emoji: '✨',
  page: { width: 100, height: 40 },
  pdf: `${lang}/${id}.pdf`,
  png: `${lang}/${id}.png`,
  fingerprint: PLAIN,
  zones: [],
  strays: [],
  unzonedSlots: [],
  bakedTexts: [],
  ...overrides,
});
const exportsWith = (perLang: (lang: string) => readonly ReturnType<typeof template>[]): readonly LanguageExport[] =>
  GABARIT_LANGUAGES.map((lang) => parseLanguageExport({ schema: 1, lang, templates: perLang(lang) }));
const captionPrint = (lang: string) => lang.charCodeAt(0).toString(16).padStart(2, '0').repeat(32);

describe('assembleGabaritExport — sept exports, un index', () => {
  test('sept empreintes égales : une seule variante « * », tirée du PDF français', () => {
    const [joy] = assembleGabaritExport(exportsWith((lang) => [template('joy.bigSmile', lang)])).gabarits;
    expect(joy?.variants).toEqual({ '*': 'fr/joy.bigSmile.pdf' });
    expect(joy?.problems).toBeUndefined();
  });

  test('des empreintes qui changent avec la langue : une variante par langue', () => {
    const [yes] = assembleGabaritExport(exportsWith((lang) => [template('answer.yes', lang, { fingerprint: captionPrint(lang) })])).gabarits;
    expect(Object.keys(yes?.variants ?? {}).sort()).toEqual([...GABARIT_LANGUAGES].sort());
    expect(yes?.variants['ar']).toBe('ar/answer.yes.pdf');
  });

  test('les zones viennent de l’export français, et une zone qui bouge avec la langue est un problème', () => {
    const steady = assembleGabaritExport(exportsWith((lang) => [template('location.pill', lang, { zones: [zone] })])).gabarits[0];
    expect(steady?.zones).toEqual([zone]);
    expect(steady?.problems).toBeUndefined();
    const moving = assembleGabaritExport(
      exportsWith((lang) => [template('time.timeTag', lang, { fingerprint: captionPrint(lang), zones: [{ ...zone, box: { ...zone.box, x: lang === 'ar' ? 30 : 10 } }] })]),
    ).gabarits[0];
    expect(moving?.problems).toEqual(['page ou zones différentes selon la langue']);
  });

  test('un texte égaré et un emplacement sans zone se disent, une fois chacun', () => {
    const [clock] = assembleGabaritExport(exportsWith((lang) => [template('time.analog', lang, { strays: ['à 14:32'], unzonedSlots: ['hour', 'minute'], bakedTexts: ['septembre'] })])).gabarits;
    expect(clock?.problems).toEqual([
      'texte égaré « à 14:32 » : une valeur d\'emplacement peinte dans un autre texte',
      'emplacement dessiné sans zone : hour',
      'emplacement dessiné sans zone : minute',
      'valeur témoin gravée dans le PDF : « septembre »',
    ]);
  });

  test('une langue manquante ou des gabarits différents arrêtent tout', () => {
    const full = exportsWith((lang) => [template('joy.a', lang)]);
    expect(() => assembleGabaritExport(full.slice(1))).toThrow(/manquent fr/);
    expect(() => assembleGabaritExport(exportsWith((lang) => [template(lang === 'de' ? 'joy.b' : 'joy.a', lang)]))).toThrow(/export de/);
  });

  test('une empreinte qui n’est pas un SHA-256 est refusée à la lecture', () => {
    expect(() => parseLanguageExport({ schema: 1, lang: 'fr', templates: [template('joy.a', 'fr', { fingerprint: 'x' })] })).toThrow();
  });
});
