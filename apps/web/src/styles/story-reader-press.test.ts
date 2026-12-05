import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';

const CSS = readFileSync(new URL('./story-reader.css', import.meta.url).pathname, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const STORY = readFileSync(new URL('../routes/story.tsx', import.meta.url).pathname, 'utf8');

const blockOf = (selector: string, from = 0): string => {
  const start = CSS.indexOf(`${selector} {`, from);
  expect(start).toBeGreaterThanOrEqual(0);
  return CSS.slice(start, CSS.indexOf('}', start));
};

const REPLY = '[data-story-scene] [data-viewer-reply]';

describe('story-reader.css — la capsule « Répondre… » de la story s’enfonce à l’appui', () => {
  test('le lecteur de stories charge sa feuille', () => {
    expect(STORY).toContain("import '@/styles/story-reader.css';");
  });

  test('appuyée, elle s’enfonce sur l’échelle de btn-press, sans transition', () => {
    const pressed = blockOf(`${REPLY}:active`);
    expect(pressed).toContain('scale: var(--press-scale)');
    expect(pressed).toContain('transition: none');
  });

  test('elle revient sur la courbe nommée de l’appui, et rien d’autre ne bouge', () => {
    const rest = blockOf(REPLY);
    expect(rest).toContain('transition: scale var(--press-return-ms) var(--press-curve)');
    expect(rest).not.toMatch(/transition:[^;]*(?:width|height|top|left|background)/);
  });

  test('sous « Réduire les animations », plus d’échelle : une opacité seule', () => {
    const media = CSS.indexOf('@media (prefers-reduced-motion: reduce)');
    expect(media).toBeGreaterThanOrEqual(0);
    const reduced = blockOf(`${REPLY}:active`, media);
    expect(reduced).toContain('scale: none');
    expect(reduced).toContain('opacity: var(--press-reduced-opacity)');
  });
});
