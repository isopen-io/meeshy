import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const sheet = read('../styles/content-press.css');

const blockOf = (query: string): string => {
  const start = sheet.indexOf(`@media (prefers-reduced-motion: ${query})`);
  if (start < 0) return '';
  const next = sheet.indexOf('@media', start + 1);
  return sheet.slice(start, next < 0 ? sheet.length : next);
};

describe('le toucher élastique d’une carte de contenu (#22421)', () => {
  const moving = blockOf('no-preference');
  const still = blockOf('reduce');

  test('sous le doigt, la carte se resserre à 0,96 en 120 ms', () => {
    expect(moving).toMatch(/a\.content-press:active\s*\{[^}]*scale:\s*0\.96;[^}]*transition:\s*scale 120ms/);
    expect(moving).toMatch(/\.content-press:has\(\.content-press-source:active\)\s*\{[^}]*scale:\s*0\.96;[^}]*transition:\s*scale 120ms/);
  });

  test('au relâché, elle revient par le ressort du kit', () => {
    expect(moving).toMatch(/\.content-press\s*\{[^}]*transition:\s*scale var\(--motion-morph-duration\) var\(--motion-morph\)/);
  });

  test('sous mouvement réduit, aucune échelle', () => {
    expect(still).not.toBe('');
    expect(still).not.toContain('scale');
    expect(sheet.replace(moving, '')).not.toContain('scale:');
  });

  test('les deux cartes posent la même classe et chargent la même feuille', () => {
    ['./content-link-card.tsx', './feed-repost-embed.tsx'].forEach((file) => {
      const source = read(file);
      expect(source).toContain("import '@/styles/content-press.css';");
      expect(source).toContain('content-press');
    });
  });
});
