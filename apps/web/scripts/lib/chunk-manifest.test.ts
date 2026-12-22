import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { chunkManifestPath, manifestOf, readChunkManifest } from './chunk-manifest.mjs';

const FILES = {
  'assets/AbC1234.js': 'assets/story-reader-AbC1234.js',
  'assets/Zz9_8-7.css': 'assets/thread-Zz9_8-7.css',
  'assets/index-D2rbXwUi.js': 'assets/index-D2rbXwUi.js',
};

const builtDist = (files: Record<string, string>, onDisk: readonly string[]): string => {
  const dist = join(mkdtempSync(join(tmpdir(), 'chunk-manifest-')), 'dist');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  for (const file of onDisk) writeFileSync(join(dist, file), '');
  writeFileSync(chunkManifestPath(dist), JSON.stringify({ files }));
  return dist;
};

describe('le manifeste de construction (#25747)', () => {
  test('il vit À CÔTÉ du dossier construit, jamais dedans', () => {
    expect(chunkManifestPath('/app/dist')).toBe('/app/dist-chunks.json');
    expect(chunkManifestPath('/app/dist-capacitor/')).toBe('/app/dist-capacitor-chunks.json');
  });

  test('un motif de budgets.json se lit sur la désignation, pas sur l’URL', () => {
    const manifest = manifestOf(FILES);
    expect(manifest.filesDesignatedBy(/^assets\/story-reader-[A-Za-z0-9_-]{7}\.js$/)).toEqual(['assets/AbC1234.js']);
    expect(manifest.filesDesignatedBy(/^assets\/AbC/)).toEqual([]);
  });

  test('une URL servie se ramène à la désignation de son fichier, requête comprise', () => {
    const manifest = manifestOf(FILES);
    expect(manifest.designateUrl('http://127.0.0.1:4173/assets/AbC1234.js?v=1')).toBe('/assets/story-reader-AbC1234.js?v=1');
    expect(manifest.designateUrl('http://127.0.0.1:4173/api/v1/me')).toBe('/api/v1/me');
  });

  test('un manifeste qui décrit le disque se lit', () => {
    const dist = builtDist(FILES, Object.keys(FILES));
    expect(readChunkManifest(dist).designationOf('assets/Zz9_8-7.css')).toBe('assets/thread-Zz9_8-7.css');
    rmSync(join(dist, '..'), { recursive: true });
  });

  test('un fichier de assets/ qu’il ne connaît pas le rend PÉRIMÉ', () => {
    const dist = builtDist(FILES, [...Object.keys(FILES), 'assets/Nouveau.js']);
    expect(() => readChunkManifest(dist)).toThrow(/PÉRIMÉ/);
    rmSync(join(dist, '..'), { recursive: true });
  });

  test('une entrée qui ne désigne plus rien le rend PÉRIMÉ', () => {
    const dist = builtDist(FILES, ['assets/AbC1234.js']);
    expect(() => readChunkManifest(dist)).toThrow(/PÉRIMÉ/);
    rmSync(join(dist, '..'), { recursive: true });
  });

  test('sans manifeste, la lecture échoue en disant comment le produire', () => {
    const dist = join(mkdtempSync(join(tmpdir(), 'chunk-manifest-')), 'dist');
    expect(() => readChunkManifest(dist)).toThrow(/bun run build/);
  });
});
