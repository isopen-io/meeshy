import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';

const SITES = [
  'call-mode-carousel.tsx',
  'call-montage-moods.tsx',
  'call-journal-toggle.tsx',
  'call-live-frame-layer.tsx',
  'call-live-frame-hold-option.tsx',
  'call-self-camera.tsx',
  'call-moderation-menu.tsx',
  'call-people-sheet.tsx',
  'call-capture-studio.tsx',
  'call-floating-pill.tsx',
  'call-pip-window.tsx',
] as const;

const sourceOf = (file: string): string => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');

describe('un seul enfoncement sur l’écran d’appel : le ressort de la pilule (#21935)', () => {
  for (const file of SITES)
    test(`${file} s’enfonce sur call-button-press, jamais sur l’échelle Tailwind`, () => {
      const source = sourceOf(file);
      expect(source).not.toMatch(/active:scale-\d+/);
      expect(source).not.toMatch(/(?<![\w-])duration-\d+(?![\w-])/);
      expect(source).toContain("import '@/styles/call-button-press.css';");
      expect(source).toContain('call-button-press');
    });
});
