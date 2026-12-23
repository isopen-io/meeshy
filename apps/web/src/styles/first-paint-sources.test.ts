import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

describe('la feuille de première peinture naît du code livré', () => {
  const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8');

  test.each(['../../scripts', '../../**/*.md', '../**/*.test.ts', '../**/*.test.tsx'])(
    'Tailwind ne lit pas %s',
    (path) => {
      expect(css).toContain(`@source not '${path}';`);
    },
  );
});
