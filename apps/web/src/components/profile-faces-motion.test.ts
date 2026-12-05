import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const css = readFileSync(fileURLToPath(new URL('../styles/profile-faces.css', import.meta.url)), 'utf8');
const source = readFileSync(fileURLToPath(new URL('./profile-faces.tsx', import.meta.url)), 'utf8');

describe('les sections d’une face montent en cascade, comme .meeshyCascade(rank:) d’iOS', () => {
  test('la feuille est chargée par le panneau des faces', () => {
    expect(source).toContain("import '@/styles/profile-faces.css';");
  });

  test('chaque section monte sur le jeton rise, décalée de son rang par le pas du kit, plafonnée au troisième', () => {
    expect(css).toContain('animation: profile-face-rise var(--motion-rise-duration) var(--motion-rise) both;');
    expect(css).toContain('calc(min(var(--profile-face-rank, 0), 3) * var(--motion-rise-step))');
  });

  test('sous « Réduire les animations », un fondu seul et aucun décalage', () => {
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain('animation-name: profile-face-fade;');
    expect(reduced).toContain('animation-delay: 0ms;');
  });
});
