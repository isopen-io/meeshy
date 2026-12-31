import { readFileSync } from 'node:fs';

import { beforeAll, describe, expect, test } from 'bun:test';

import { kernelTextOf, loadKernelCatalog } from '../i18n-kernel';
import { chosenKernelName, freeKernelName, shownKernelName } from './kernel-names';

type Vectors = {
  readonly chosen: readonly { readonly name: string; readonly mimeType: string; readonly expected: string | null }[];
  readonly shown: readonly { readonly name: string; readonly mimeType: string; readonly addedAt: string; readonly timeZone: string; readonly expected: string }[];
  readonly free: readonly { readonly name: string; readonly taken: readonly string[]; readonly expected: string }[];
};
const vectors = JSON.parse(readFileSync(new URL('../../../../../packages/shared/fixtures/kernel-names.vectors.json', import.meta.url), 'utf8')) as Vectors;

beforeAll(async () => void (await Promise.all([loadKernelCatalog('fr'), loadKernelCatalog('ar')])));

const WORDS = { photo: 'Photo', video: 'Vidéo', audio: 'Audio', document: 'Document' } as const;
const said = (expected: string): string => expected.replace(/\{(\w+)\}/, (_, word: keyof typeof WORDS) => WORDS[word]);

describe('la loi de nom du Kernel, commune aux trois apps (#26578)', () => {
  test('les cas communs sont bien là', () => expect([vectors.chosen.length, vectors.shown.length, vectors.free.length]).toEqual([14, 7, 5]));

  for (const { name, mimeType, expected } of vectors.chosen) {
    test(`choisi par une personne ? « ${name} » (${mimeType})`, () => expect(chosenKernelName(name, mimeType)).toBe(expected));
  }

  for (const { name, mimeType, addedAt, timeZone, expected } of vectors.shown) {
    test(`montré : « ${name} » (${mimeType}, ${timeZone})`, () => expect(shownKernelName({ name, mimeType, addedAtMs: Date.parse(addedAt) }, kernelTextOf('fr'), timeZone)).toBe(said(expected)));
  }

  for (const { name, taken, expected } of vectors.free) {
    test(`« ${name} » à côté de ${String(taken.length)} : ${expected}`, () => expect(freeKernelName(name, taken)).toBe(expected));
  }

  test('le mot est celui de la langue de l’interface, les chiffres restent les mêmes', () => {
    expect(shownKernelName({ name: '', mimeType: 'video/mp4', addedAtMs: Date.parse('2026-12-07T15:33:12Z') }, kernelTextOf('ar'), 'UTC')).toBe('فيديو 2026-12-07 15.33.12.mp4');
  });

  test('sans fuseau donné, l’heure est celle de l’appareil', () => {
    const at = new Date(2026, 11, 7, 9, 5, 3);
    expect(shownKernelName({ name: '', mimeType: 'image/png', addedAtMs: at.getTime() }, kernelTextOf('fr'))).toBe('Photo 2026-12-07 09.05.03.png');
  });
});
