import { describe, expect, test } from 'bun:test';

import { assetFileNames, caseCollisions, designationOf, designations, type EmittedFile } from './chunk-manifest';

const chunk = (fileName: string, name: string, isEntry = false): EmittedFile => ({ type: 'chunk', fileName, name, isEntry });
const asset = (fileName: string, ...names: string[]): EmittedFile => ({ type: 'asset', fileName, names });

describe('la désignation d’un fichier émis (#25747)', () => {
  test('un chunk sous sa seule empreinte se désigne par le chemin qu’il aurait porté avec son nom', () => {
    expect(designationOf(chunk('assets/AbC12-_.js', 'story-reader'))).toBe('assets/story-reader-AbC12-_.js');
  });

  test('le suffixe que rolldown ajoute à une empreinte déjà prise reste dans la désignation, qui reste unique', () => {
    const files = [chunk('assets/AbC1234.js', 'thread'), chunk('assets/abc12342.js', 'thread')];
    expect(Object.values(designations(files))).toEqual(['assets/thread-AbC1234.js', 'assets/thread-abc12342.js']);
  });

  test('une feuille d’écran se désigne par le nom de sa source CSS', () => {
    expect(designationOf(asset('assets/Zz9_8-7.css', 'story-reader.css'))).toBe('assets/story-reader-Zz9_8-7.css');
  });

  test('une entrée, un worker, une police ou un binaire gardent leur chemin : rien ne les a renommés', () => {
    expect(designationOf(chunk('assets/index-D2rbXwUi.js', 'index', true))).toBe('assets/index-D2rbXwUi.js');
    expect(designationOf(asset('assets/video-effects-worker-BBecrphL.js', 'video-effects-worker.js'))).toBe('assets/video-effects-worker-BBecrphL.js');
    expect(designationOf(asset('assets/inter-latin-AbCdEfGh.woff2', 'inter-latin.woff2'))).toBe('assets/inter-latin-AbCdEfGh.woff2');
  });

  test('seules les feuilles prennent l’empreinte seule parmi les actifs', () => {
    expect(assetFileNames({ names: ['thread.css'] })).toBe('assets/[hash:7][extname]');
    expect(assetFileNames({ names: ['inter-latin.woff2'] })).toBe('assets/[name]-[hash][extname]');
  });
});

describe('deux fichiers ne diffèrent jamais que par la casse', () => {
  test('une paire qui ne diffère que par la casse est nommée', () => {
    expect(caseCollisions([chunk('assets/AbC1234.js', 'a'), chunk('assets/abc1234.js', 'b'), asset('assets/AbC1234.css', 'a.css')])).toEqual([
      'assets/AbC1234.js / assets/abc1234.js',
    ]);
  });

  test('des empreintes distinctes ne sont pas une collision', () => {
    expect(caseCollisions([chunk('assets/AbC1234.js', 'a'), chunk('assets/AbC1235.js', 'a')])).toEqual([]);
  });
});
