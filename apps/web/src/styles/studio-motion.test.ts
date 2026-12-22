import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';

const APP = readFileSync(new URL('./app.css', import.meta.url).pathname, 'utf8');

const studioAnimations = (): readonly string[] =>
  [...APP.matchAll(/\n\.studio-[a-z-]+[^{]*\{([^}]*)\}/g)]
    .map((match) => match[1] ?? '')
    .flatMap((body) => [...body.matchAll(/animation:\s*([^;]+);/g)].map((line) => (line[1] ?? '').trim()))
    .filter((value) => value !== 'none');

describe('le mouvement du studio vient des jetons du kit', () => {
  test('chaque animation du studio lit sa durée et sa courbe dans --motion-*', () => {
    const animations = studioAnimations();
    expect(animations.length).toBeGreaterThan(3);
    for (const animation of animations) {
      expect(animation).toMatch(/var\(--motion-[a-z-]+-duration\)/);
      expect(animation).not.toMatch(/\b\d+m?s\b|ease-out|ease-in|cubic-bezier/);
    }
  });
});
