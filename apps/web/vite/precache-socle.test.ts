import { describe, expect, test } from 'bun:test';

import { isAdminCode, keepSocle, selectSocle, socleViolations, type BuiltChunk } from './precache-socle';

const chunk = (overrides: Partial<BuiltChunk> & Pick<BuiltChunk, 'fileName'>): BuiltChunk => ({
  name: overrides.fileName.replace(/^assets\//, '').replace(/-.*$/, ''),
  isEntry: false,
  imports: [],
  css: [],
  modules: [],
  ...overrides,
});

const bundle = (): readonly BuiltChunk[] => [
  chunk({ fileName: 'assets/index-a.js', name: 'index', isEntry: true, imports: ['assets/core-b.js'], css: ['assets/index-a.css'], modules: ['src/main.tsx'] }),
  chunk({ fileName: 'assets/core-b.js', modules: ['src/lib/core.ts'] }),
  chunk({ fileName: 'assets/thread-c.js', imports: ['assets/bubble-d.js', 'assets/core-b.js'], css: ['assets/thread-c.css'], modules: ['src/routes/thread.tsx'] }),
  chunk({ fileName: 'assets/bubble-d.js', modules: ['src/components/bubble.tsx'] }),
  chunk({ fileName: 'assets/admin-users-e.js', imports: ['assets/admin-kit-f.js'], css: ['assets/admin-users-e.css'], modules: ['src/routes/admin-users.tsx'] }),
  chunk({ fileName: 'assets/admin-kit-f.js', modules: ['src/components/admin/kit.tsx'] }),
  chunk({ fileName: 'assets/libsignal-build-entry-g.js', name: 'libsignal-build-entry', isEntry: true, modules: ['src/lib/e2ee/libsignal-build-entry.ts'] }),
];

describe('le socle hors ligne du précache (#25664, D-269)', () => {
  test("l'entrée du document, ses importations statiques et sa feuille y sont", () => {
    const { files, missing } = selectSocle(bundle(), []);
    expect(missing).toEqual([]);
    expect([...files].sort()).toEqual(['assets/core-b.js', 'assets/index-a.css', 'assets/index-a.js']);
  });

  test("un écran du chemin nominal y entre avec sa fermeture statique et ses feuilles", () => {
    const { files } = selectSocle(bundle(), ['src/routes/thread.tsx']);
    expect(files.has('assets/thread-c.js')).toBe(true);
    expect(files.has('assets/bubble-d.js')).toBe(true);
    expect(files.has('assets/thread-c.css')).toBe(true);
  });

  test("l'administration n'y entre pas, ni une autre entrée de construction", () => {
    const { files } = selectSocle(bundle(), ['src/routes/thread.tsx']);
    expect([...files].filter((file) => file.includes('admin'))).toEqual([]);
    expect(files.has('assets/libsignal-build-entry-g.js')).toBe(false);
  });

  test("un écran du socle qui emporte un module d'administration est NOMMÉ avec son chunk", () => {
    const fuite = bundle().map((c) => (c.fileName === 'assets/thread-c.js' ? { ...c, imports: [...c.imports, 'assets/admin-kit-f.js'] } : c));
    expect(selectSocle(fuite, ['src/routes/thread.tsx']).admin).toEqual(['src/components/admin/kit.tsx (assets/admin-kit-f.js)']);
    expect(selectSocle(bundle(), ['src/routes/thread.tsx']).admin).toEqual([]);
  });

  test("le code d'administration se lit par module, le rôle du lecteur n'en est pas", () => {
    expect(isAdminCode('src/routes/admin-users.tsx')).toBe(true);
    expect(isAdminCode('src/components/admin/kit.tsx')).toBe(true);
    expect(isAdminCode('src/lib/api/admin-users.ts')).toBe(true);
    expect(isAdminCode('src/lib/i18n-admin-catalog.ts')).toBe(true);
    expect(isAdminCode('src/lib/interface-catalogs/catalog-admin-fr.ts')).toBe(true);
    expect(isAdminCode('src/lib/interface-catalogs/admin/audit-reglages-fr.ts')).toBe(true);
    expect(isAdminCode('src/lib/api/admin.ts')).toBe(false);
    expect(isAdminCode('src/routes/thread.tsx')).toBe(false);
  });

  test('le flou par segmentation et les noms des emojis ne sont jamais précachés, même atteints par le socle — désignés par leur nom de chunk, que l’URL ne porte plus (#25747)', () => {
    const atteints = [
      ...bundle().map((c) => (c.fileName === 'assets/thread-c.js' ? { ...c, imports: [...c.imports, 'assets/Seg1234.js', 'assets/Emo1234.js'] } : c)),
      chunk({ fileName: 'assets/Seg1234.js', name: 'video-effects-segmentation' }),
      chunk({ fileName: 'assets/Emo1234.js', name: 'emoji-names-fr' }),
    ];
    const { files } = selectSocle(atteints, ['src/routes/thread.tsx']);
    expect(files.has('assets/Seg1234.js')).toBe(false);
    expect(files.has('assets/Emo1234.js')).toBe(false);
    expect(files.has('assets/bubble-d.js')).toBe(true);
  });

  test('un module du socle introuvable est NOMMÉ, jamais ignoré', () => {
    expect(selectSocle(bundle(), ['src/routes/disparu.tsx']).missing).toEqual(['src/routes/disparu.tsx']);
  });

  test("sans l'entrée du document, la sélection le dit", () => {
    const sansEntree = bundle().filter((c) => c.name !== 'index');
    expect(selectSocle(sansEntree, []).missing).toEqual(["l'entrée « index » du document"]);
  });

  test('le verdict de construction nomme le module manquant et le code d’administration emporté', () => {
    const fuite = bundle().map((c) => (c.fileName === 'assets/thread-c.js' ? { ...c, imports: ['assets/admin-kit-f.js'] } : c));
    expect(socleViolations(selectSocle(fuite, ['src/routes/thread.tsx', 'src/routes/disparu.tsx']))).toEqual([
      'le socle hors ligne est introuvable dans le bundle : src/routes/disparu.tsx',
      "le précache emporterait du code d'administration : src/components/admin/kit.tsx (assets/admin-kit-f.js)",
    ]);
    expect(socleViolations(selectSocle(bundle(), ['src/routes/thread.tsx']))).toEqual([]);
  });

  test('le manifeste ne garde que le code du socle ; documents et images passent', () => {
    const socle = new Set(['assets/index-a.js']);
    const entries = [
      { url: 'index.html', revision: '1' },
      { url: 'assets/index-a.js', revision: null },
      { url: 'assets/admin-users-e.js', revision: null },
      { url: 'assets/admin-users-e.css', revision: null },
      { url: 'brand/logo.png', revision: '2' },
    ];
    expect(keepSocle(entries, socle).map((entry) => entry.url)).toEqual(['index.html', 'assets/index-a.js', 'brand/logo.png']);
  });
});
