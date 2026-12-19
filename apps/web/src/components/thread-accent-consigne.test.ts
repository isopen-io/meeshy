import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('../..', import.meta.url));

const SITES = [
  'src/components/thread-composer-fold.tsx',
  'src/components/composer-audio-trim.tsx',
  'src/components/composer-sticker-sheet.tsx',
  'src/components/message-swipe.tsx',
  'src/styles/thread-menu.css',
] as const;

const bareBrand = (text: string): readonly string[] =>
  text
    .split('\n')
    .filter((line) => line.replaceAll('var(--accent, var(--color-ios-brand))', '').includes('var(--color-ios-brand)'));

describe('l’accent de la conversation gouverne le composeur et les gestes de bulle', () => {
  for (const path of SITES)
    test(`${path} ne lit la couleur de marque qu’en repli de l’accent`, () => {
      expect(bareBrand(readFileSync(`${APP}${path}`, 'utf8'))).toEqual([]);
    });
});
