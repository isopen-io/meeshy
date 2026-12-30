import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';

/**
 * L'APPUI D'UN AVATAR-LIEN (#18331, N6) — `.avatar-profile-link` s'enfonce
 * dans l'image même, sur l'échelle et la courbe de `btn-press` (ui.css),
 * et ne garde sous « Réduire les animations » que l'opacité, sans échelle.
 */
const CSS = readFileSync(new URL('./avatar.css', import.meta.url).pathname, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const blockOf = (selector: string, from = 0): string => {
  const start = CSS.indexOf(`${selector} {`, from);
  expect(start).toBeGreaterThanOrEqual(0);
  return CSS.slice(start, CSS.indexOf('}', start));
};

describe('avatar.css — l’avatar-lien répond à l’appui', () => {
  test('appuyé, il s’enfonce sur l’échelle de l’appui, sans transition à l’appui', () => {
    const pressed = blockOf('.avatar-profile-link:active');
    expect(pressed).toContain('scale: var(--press-scale)');
    expect(pressed).toContain('transition: none');
  });

  test('il revient sur la courbe nommée de l’appui', () => {
    expect(blockOf('.avatar-profile-link')).toContain('transition: scale var(--press-return-ms) var(--press-curve)');
  });

  test('sous « Réduire les animations », plus d’échelle : une opacité seule', () => {
    const media = CSS.indexOf('@media (prefers-reduced-motion: reduce)');
    expect(media).toBeGreaterThanOrEqual(0);
    const reduced = blockOf('.avatar-profile-link:active', media);
    expect(reduced).toContain('scale: none');
    expect(reduced).toContain('opacity: var(--press-reduced-opacity)');
  });
});
