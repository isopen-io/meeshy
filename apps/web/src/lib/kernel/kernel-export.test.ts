import { beforeAll, expect, test } from 'bun:test';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';

import { exportedFile } from './kernel-export';
import type { KernelEntry } from './kernel-library';

beforeAll(async () => void (await loadKernelCatalog('fr')));

const typeOf = (mimeType: string): string => exportedFile({ manifest: { name: 'f', mimeType, addedAtMs: 0 } } as KernelEntry, new Blob(['x']), kernelTextOf('fr')).type;

test('un document de bureau garde son type', () => {
  const kept = [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/postscript',
    'image/jpeg',
  ];
  expect(kept.map(typeOf)).toEqual(kept);
});

test('un contenu que le navigateur exécuterait part comme un fichier quelconque, quelle que soit son écriture', () => {
  const active = ['text/html', 'TEXT/HTML; charset=utf-8', 'application/xhtml+xml', 'image/svg+xml', 'text/xml', 'application/xml', 'application/rss+xml', 'text/javascript', 'application/x-javascript', 'text/ecmascript', ''];
  expect(active.map(typeOf)).toEqual(active.map(() => 'application/octet-stream'));
});
