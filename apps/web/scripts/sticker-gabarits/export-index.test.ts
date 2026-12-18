import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import { GABARIT_LANGUAGES, GABARIT_PDF_PATH, gabaritFrame, gabaritItemKey, parseGabaritExportIndex, zoneFitProblems, zoneOnCanvas, type ExportedZone } from './export-index';

const graphic = (id: string) => ({ id, family: id.split('.')[0], emoji: '✨', page: { width: 120, height: 80 }, variants: { '*': `${id}.pdf` }, zones: [], problems: [] });
const captioned = (id: string) => ({ ...graphic(id), variants: Object.fromEntries(GABARIT_LANGUAGES.map((lang) => [lang, `${id}.${lang}.pdf`])) });
const index = (gabarits: readonly unknown[]) => ({ schema: 1, gabarits });

const zone = (overrides: Partial<ExportedZone> = {}): ExportedZone => ({
  slot: 'placeName',
  box: { x: 20, y: 10, width: 80, height: 30 },
  fontSize: 14,
  maxLines: 1,
  maxLength: 20,
  defaultText: 'Le Marais',
  color: '#FFFFFF',
  weight: 'bold',
  align: 'start',
  ...overrides,
});

describe('parseGabaritExportIndex — deux cents gabarits, tous ou rien', () => {
  test('un index complet se lit', () => {
    const all = Array.from({ length: 3 }, (_, i) => graphic(`joy.motif${i}`));
    expect(parseGabaritExportIndex(index(all), 3).map((g) => g.id)).toEqual(['joy.motif0', 'joy.motif1', 'joy.motif2']);
  });

  test('un gabarit de moins, ou un doublon, arrête tout', () => {
    expect(() => parseGabaritExportIndex(index([graphic('joy.a'), graphic('joy.b')]), 3)).toThrow(/attendu 3/);
    expect(() => parseGabaritExportIndex(index([graphic('joy.a'), graphic('joy.a'), graphic('joy.b')]), 3)).toThrow(/2 uniques/);
  });

  test('un gabarit à légende porte ses sept langues, et la variante « * » est seule', () => {
    expect(parseGabaritExportIndex(index([captioned('answer.yes')]), 1)).toHaveLength(1);
    const missing = { ...captioned('answer.yes'), variants: { fr: 'a.pdf', en: 'b.pdf' } };
    expect(() => parseGabaritExportIndex(index([missing]), 1)).toThrow(/sept langues/);
    const mixed = { ...graphic('answer.yes'), variants: { '*': 'a.pdf', fr: 'b.pdf' } };
    expect(() => parseGabaritExportIndex(index([mixed]), 1)).toThrow(/seule/);
  });

  test('un index sans la liste des problèmes est refusé : seul l’assemblage le produit', () => {
    const { problems: _absent, ...bare } = graphic('joy.a');
    expect(() => parseGabaritExportIndex(index([bare]), 1)).toThrow();
  });

  test('un identifiant d’une autre famille ou un champ inconnu sont refusés', () => {
    expect(() => parseGabaritExportIndex(index([{ ...graphic('joy.a'), family: 'mood' }]), 1)).toThrow(/famille/);
    expect(() => parseGabaritExportIndex(index([{ ...graphic('joy.a'), url: 'x' }]), 1)).toThrow();
  });
});

describe('GABARIT_PDF_PATH — un PDF de l’export reste dans son dossier', () => {
  test('le dossier de langue est admis, un chemin qui remonte ou absolu ne l’est pas', () => {
    expect(GABARIT_PDF_PATH.test('fr/location.pill.pdf')).toBe(true);
    expect(GABARIT_PDF_PATH.test('pt-BR/answer.yes.pdf')).toBe(true);
    expect(GABARIT_PDF_PATH.test('answer.yes.ar.pdf')).toBe(true);
    expect(GABARIT_PDF_PATH.test('../secret.pdf')).toBe(false);
    expect(GABARIT_PDF_PATH.test('/etc/x.pdf')).toBe(false);
    expect(GABARIT_PDF_PATH.test('fr/../../x.y.pdf')).toBe(false);
  });
});

describe('gabaritItemKey — la clé d’item est l’identifiant, comme le disent les vecteurs partagés', () => {
  test('le gabarit des vecteurs garde point et capitale', () => {
    const vectors = JSON.parse(readFileSync(new URL('../../../../packages/shared/fixtures/sticker-ref/sticker-ref.vectors.json', import.meta.url), 'utf8')) as unknown;
    const keys = JSON.stringify(vectors).match(/"pack":"meeshy-gabarits"[^}]*?"key":"([^"]+)"/)?.[1];
    expect(keys).toBe('love.heartFrame');
    expect(gabaritItemKey('love.heartFrame')).toBe(keys);
  });

  test('un identifiant plus long que la clé d’item admise est refusé à la lecture', () => {
    expect(() => parseGabaritExportIndex(index([graphic(`joy.${'a'.repeat(40)}`)]), 1)).toThrow();
  });
});

describe('zoneOnCanvas — une zone mesurée dans la page se pose sur le carré de 512, au cadrage du film', () => {
  test('la boîte suit l’échelle et le centrage de la page, la taille de police aussi', () => {
    const placed = zoneOnCanvas(zone(), gabaritFrame({ width: 120, height: 80 }));
    const scale = 512 / 120;
    expect(placed.box).toEqual({ x: Math.floor(20 * scale), y: Math.floor((512 - 80 * scale) / 2 + 10 * scale), width: Math.ceil(80 * scale), height: Math.ceil(30 * scale) });
    expect(placed.maxFontSize).toBe(Math.round(14 * scale));
    expect(placed.minFontSize).toBe(14);
  });

  test('une boîte qui déborde de la page reste dans la toile', () => {
    const placed = zoneOnCanvas(zone({ box: { x: 100, y: 70, width: 40, height: 30 } }), gabaritFrame({ width: 120, height: 80 }));
    expect(placed.box.x + placed.box.width).toBeLessThanOrEqual(512);
    expect(placed.box.y + placed.box.height).toBeLessThanOrEqual(512);
  });

  test('la longueur annoncée est ramenée à ce que la zone loge, jamais plus que le plafond', () => {
    const frame = gabaritFrame({ width: 120, height: 80 });
    const roomy = zoneOnCanvas(zone({ maxLength: 20 }), frame);
    expect(roomy.maxLength).toBe(20);
    expect(zoneFitProblems(roomy)).toEqual([]);
    const narrow = zoneOnCanvas(zone({ maxLength: 60, box: { x: 20, y: 10, width: 40, height: 8 } }), frame);
    expect(narrow.maxLength).toBeLessThan(60);
    expect(narrow.maxLength).toBeGreaterThanOrEqual('Le Marais'.length);
  });

  test('un texte par défaut qui ne loge pas reste un problème dit, jamais une longueur rognée sous lui', () => {
    const frame = gabaritFrame({ width: 120, height: 80 });
    const cramped = zoneOnCanvas(zone({ box: { x: 20, y: 10, width: 6, height: 5 } }), frame);
    expect(cramped.maxLength).toBe('Le Marais'.length);
    expect(zoneFitProblems(cramped).length).toBeGreaterThan(0);
  });

  test('une zone plus étroite que le plancher du schéma des packs est un problème dit au tournage', () => {
    const thin = zoneOnCanvas(zone({ box: { x: 20, y: 10, width: 80, height: 5 } }), gabaritFrame({ width: 120, height: 80 }));
    expect(zoneFitProblems(thin).some((problem) => problem.includes('sous 32 px'))).toBe(true);
  });

  test('le libellé vient de l’emplacement', () => {
    expect(zoneOnCanvas(zone(), gabaritFrame({ width: 120, height: 80 })).label).toBe('Lieu');
  });
});
