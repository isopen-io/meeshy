import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

describe('la feuille de première peinture naît du code livré', () => {
  const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8');

  for (const path of ['../../scripts', '../../**/*.md', '../**/*.test.ts', '../**/*.test.tsx']) {
    test(`Tailwind ne lit pas ${path}`, () => {
      expect(css).toContain(`@source not '${path}';`);
    });
  }
});
