import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';

const css = readFileSync(join(import.meta.dir, 'video-tile.css'), 'utf8');

const reducedBlock = (): string => css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));

describe('le mouvement de la tuile vidéo du fil (#21550)', () => {
  test('les contrôles de tête montent sur `--motion-rise`, sans figer leur transformation après coup', () => {
    expect(css).toMatch(/\.video-tile-head\s*\{[^}]*animation:[^;]*var\(--motion-rise-duration\)\s+var\(--motion-rise\)\s+backwards/);
  });

  test('le ▶︎ central rebondit à l’appui sur le ressort du kit', () => {
    expect(css).toMatch(/\.video-tile-play\s*\{[^}]*transition:\s*scale\s+var\(--motion-morph-duration\)\s+var\(--motion-morph\)/);
    expect(css).toMatch(/\.video-tile-play:active\s*\{[^}]*scale:\s*0\.\d+/);
  });

  test('sous mouvement réduit, ni montée ni rebond', () => {
    expect(reducedBlock()).toMatch(/\.video-tile-head\s*\{[^}]*animation:\s*none/);
    expect(reducedBlock()).toMatch(/\.video-tile-play:active\s*\{[^}]*scale:\s*none/);
  });

  test('seuls `transform`, `scale` et `opacity` s’animent', () => {
    const frames = css.slice(css.indexOf('@keyframes'), css.indexOf('}', css.indexOf('to {')) + 1);
    expect(frames).not.toMatch(/\b(width|height|top|left|inset|margin)\s*:/);
  });
});
