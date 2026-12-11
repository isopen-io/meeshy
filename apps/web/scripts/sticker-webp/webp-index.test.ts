import { describe, expect, test } from 'bun:test';

import {
  catalogueWebpAsset,
  catalogueWebpReaderBytes,
  compareReplay,
  mergeCatalogueWebpEntries,
  parseCatalogueWebpIndex,
  serializeCatalogueWebpIndex,
  type CatalogueWebpEntry,
  type CatalogueWebpIndex,
} from './webp-index';

const sha = (digit: string): string => digit.repeat(64);
const entry = (o: Partial<CatalogueWebpEntry> & Pick<CatalogueWebpEntry, 'id'>): CatalogueWebpEntry => {
  const sha256 = o.sha256 ?? sha('a');
  return { lang: '*', src: catalogueWebpAsset({ sha256 }), sha256, bytes: 1024, frames: 12, svg: sha('b'), ...o };
};
const index = (stickers: readonly CatalogueWebpEntry[]): CatalogueWebpIndex => ({
  version: 1,
  size: 512,
  toolchain: { platform: 'darwin-arm64', chromium: '159.0.8154.6', sharp: '0.35.6', libwebp: '1.6.0' },
  count: stickers.length,
  stickers,
});
const raw = (o: Readonly<Record<string, unknown>>): unknown => ({ ...JSON.parse(serializeCatalogueWebpIndex(index([entry({ id: 'cat.fait-main.bravo' })]))), ...o });
const problemsOf = (value: unknown): readonly string[] => {
  const reading = parseCatalogueWebpIndex(value);
  return reading.ok ? [] : reading.problems;
};

describe('l’index des WebP du catalogue — ce que lit le lot des manifestes (C2b)', () => {
  test('s’écrit une entrée par ligne, triée par identité puis langue, et se relit à l’identique', () => {
    const written = serializeCatalogueWebpIndex(index([entry({ id: 'cat.moqueurs.zut', lang: 'fr' }), entry({ id: 'cat.fait-main.bravo' }), entry({ id: 'cat.moqueurs.zut', lang: 'en' })]));
    const lines = written.split('\n');
    expect(lines.filter((line) => line.startsWith('    {"id"'))).toHaveLength(3);
    expect(lines.filter((line) => line.startsWith('    {"id"')).map((line) => (JSON.parse(line.replace(/,$/, '')) as CatalogueWebpEntry).lang)).toEqual(['*', 'en', 'fr']);
    expect(written.endsWith('}\n')).toBe(true);
    const reread = parseCatalogueWebpIndex(JSON.parse(written));
    expect(reread.ok && serializeCatalogueWebpIndex(reread.index)).toBe(written);
  });

  test('l’adresse d’une entrée est celle du magasin adressé par contenu : seize caractères de l’empreinte, puis .webp', () => {
    expect(catalogueWebpAsset(entry({ id: 'cat.fait-main.bravo', sha256: `0123456789abcdef${'f'.repeat(48)}` }))).toBe('0123456789abcdef.webp');
  });

  test('chaque entrée écrit son fichier au magasin en `src`, comme l’index des films : c’est lui qu’engage la garde des orphelins du magasin', () => {
    const written = serializeCatalogueWebpIndex(index([entry({ id: 'cat.fait-main.bravo', sha256: `0123456789abcdef${'f'.repeat(48)}` })]));
    const line = (written.split('\n').find((text) => text.startsWith('    {"id"')) ?? '{}').replace(/,$/, '');
    expect(Object.keys(JSON.parse(line) as object)).toEqual(['id', 'lang', 'src', 'sha256', 'bytes', 'frames', 'svg']);
    expect((JSON.parse(line) as CatalogueWebpEntry).src).toBe('0123456789abcdef.webp');
  });

  test('refuse un `src` qui n’est pas l’adresse de son empreinte, et une entrée qui n’en porte pas', () => {
    expect(problemsOf(raw({ stickers: [entry({ id: 'cat.fait-main.bravo', src: 'ffffffffffffffff.webp' })] }))).toEqual(['stickers.0.src']);
    expect(problemsOf(raw({ stickers: [entry({ id: 'cat.fait-main.bravo', src: `${'a'.repeat(16)}.lottie` })] }))).toEqual(['stickers.0.src']);
    const { id, lang, sha256, bytes, frames, svg } = entry({ id: 'cat.fait-main.bravo' });
    expect(problemsOf(raw({ stickers: [{ id, lang, sha256, bytes, frames, svg }] }))).toEqual(['stickers.0.src']);
  });

  test('refuse une empreinte qui n’est pas un SHA-256 en hexadécimal minuscule', () => {
    expect(problemsOf(raw({ stickers: [entry({ id: 'cat.fait-main.bravo', sha256: 'A'.repeat(64) })] }))).toEqual(['stickers.0.sha256']);
  });

  test('refuse une langue que le catalogue ne sert pas, et une identité qui n’est pas celle du catalogue', () => {
    expect(problemsOf(raw({ stickers: [{ ...entry({ id: 'cat.fait-main.bravo' }), lang: 'zh' }] }))).toEqual(['stickers.0.lang']);
    expect(problemsOf(raw({ stickers: [entry({ id: 'mee.bravo' })] }))).toEqual(['stickers.0.id']);
  });

  test('refuse un champ qu’il ne connaît pas : rien ne voyage à côté', () => {
    expect(problemsOf(raw({ stickers: [{ ...entry({ id: 'cat.fait-main.bravo' }), url: 'https://exemple.test/x.webp' }] }))).toEqual(['stickers.0']);
  });

  test('refuse un poids au-delà du plafond animé, et une entrée sans image', () => {
    expect(problemsOf(raw({ stickers: [entry({ id: 'cat.fait-main.bravo', bytes: 500 * 1024 + 1 })] }))).toEqual(['stickers.0.bytes']);
    expect(problemsOf(raw({ stickers: [entry({ id: 'cat.fait-main.bravo', frames: 0 })] }))).toEqual(['stickers.0.frames']);
  });

  test('refuse deux entrées pour la même identité dans la même langue, et un compte qui ment', () => {
    expect(problemsOf(raw({ count: 2, stickers: [entry({ id: 'cat.fait-main.bravo' }), entry({ id: 'cat.fait-main.bravo', sha256: sha('c') })] }))).toEqual(['stickers.1']);
    expect(problemsOf(raw({ count: 3 }))).toEqual(['count']);
  });

  test('refuse une autre version du format, ou une autre toile', () => {
    expect(problemsOf(raw({ version: 2 }))).toEqual(['version']);
    expect(problemsOf(raw({ size: 256 }))).toEqual(['size']);
  });
});

describe('mergeCatalogueWebpEntries — un rendu partiel remplace ses entrées et garde les autres', () => {
  test('une identité rendue dans une langue remplace la sienne, les autres restent, et l’ordre est celui de l’index', () => {
    const previous = [entry({ id: 'cat.fait-main.bravo' }), entry({ id: 'cat.moqueurs.zut', lang: 'en' }), entry({ id: 'cat.moqueurs.zut', lang: 'fr' })];
    const merged = mergeCatalogueWebpEntries(previous, [entry({ id: 'cat.moqueurs.zut', lang: 'en', sha256: sha('c') }), entry({ id: 'cat.instants.aube' })]);
    expect(merged.map((item) => `${item.id} ${item.lang} ${item.sha256.slice(0, 1)}`)).toEqual(['cat.fait-main.bravo * a', 'cat.instants.aube * a', 'cat.moqueurs.zut en c', 'cat.moqueurs.zut fr a']);
  });
});

describe('compareReplay — rejouer le rendu rend les mêmes octets, ou le dit chiffré', () => {
  test('les entrées identiques se comptent, chaque différence se nomme', () => {
    const expected = [entry({ id: 'cat.fait-main.a' }), entry({ id: 'cat.fait-main.b' }), entry({ id: 'cat.fait-main.c' })];
    const replayed = [entry({ id: 'cat.fait-main.a' }), entry({ id: 'cat.fait-main.b', sha256: sha('d'), bytes: 2048 }), entry({ id: 'cat.fait-main.e' })];
    expect(compareReplay(expected, replayed)).toEqual({
      identical: 1,
      changed: [{ id: 'cat.fait-main.b', lang: '*', expected: sha('a'), found: sha('d') }],
      missing: [{ id: 'cat.fait-main.c', lang: '*' }],
      extra: [{ id: 'cat.fait-main.e', lang: '*' }],
    });
  });
});

describe('catalogueWebpReaderBytes — ce qu’un lecteur qui aurait tout vu aurait téléchargé, dans sa langue', () => {
  const shelf = [
    entry({ id: 'cat.fait-main.bravo', bytes: 100 }),
    entry({ id: 'cat.moqueurs.zut', lang: 'fr', bytes: 10 }),
    entry({ id: 'cat.moqueurs.zut', lang: 'ar', bytes: 20 }),
    entry({ id: 'cat.moqueurs.cheh', lang: 'ar', bytes: 5 }),
  ];

  test('un pack dessiné dans une seule langue sert sa variante « * » à tous', () => {
    expect(catalogueWebpReaderBytes(shelf, 'de')).toBe(100);
  });

  test('un pack écrit sert la langue du lecteur quand il y est dessiné, sinon sa langue d’écriture', () => {
    expect(catalogueWebpReaderBytes(shelf, 'ar')).toBe(100 + 20 + 5);
    expect(catalogueWebpReaderBytes(shelf, 'fr')).toBe(100 + 10);
    expect(catalogueWebpReaderBytes(shelf, 'zh')).toBe(100 + 10);
  });

  test('une variante rendue en film ne pèse rien ici : le lecteur la télécharge ailleurs', () => {
    expect(catalogueWebpReaderBytes(shelf, 'en')).toBe(100);
  });
});
