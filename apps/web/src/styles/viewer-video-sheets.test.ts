import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');

const CHROME = read('./viewer-chrome.css');
const TRANSPORT = read('./media-transport.css');

const blockOf = (css: string, selector: string): string => {
  const start = css.indexOf(`${selector} {`);
  return start < 0 ? '' : css.slice(start, css.indexOf('}', start));
};

const reducedOf = (css: string): string => {
  const start = css.indexOf('@media (prefers-reduced-motion: reduce)');
  return start < 0 ? '' : css.slice(start);
};

describe('Le chrome de la visionneuse — ce que le doigt voit répondre (#21530)', () => {
  test('une ligne de menu se teinte au survol, au foyer et sous le doigt, sans transition', () => {
    expect(blockOf(CHROME, '[data-viewer-menu-item]:hover')).toContain('background-color');
    const focused = blockOf(CHROME, '[data-viewer-menu-item]:focus-visible');
    expect(focused).toContain('background-color');
    expect(focused).toContain('outline-offset: -2px');
    expect(blockOf(CHROME, '[data-viewer-menu-item]:active')).toContain('12%');
    expect(CHROME).not.toMatch(/\[data-viewer-menu-item\][^{]*\{[^}]*transition/);
  });

  test("un émoji déjà posé porte un fond d'accent, et tout émoji s'enfonce sous le doigt", () => {
    expect(blockOf(CHROME, "[data-viewer-reaction][aria-pressed='true']")).toContain('var(--accent, var(--color-ios-brand))');
    expect(blockOf(CHROME, '[data-viewer-reaction]:active > span')).toContain('scale(0.88)');
    expect(reducedOf(CHROME)).toContain('[data-viewer-reaction]:active > span');
  });

  test("la traînée d'émojis grandit depuis le bord de fin, dans les deux sens d'écriture, et sort en fondu seul", () => {
    expect(blockOf(CHROME, '[data-viewer-reactions]')).toContain('transform-origin: right center');
    expect(blockOf(CHROME, '[data-viewer-reactions]:dir(rtl)')).toContain('transform-origin: left center');
    expect(blockOf(CHROME, '[data-viewer-reactions][data-leaving]')).toContain('--layer-scale: 1');
  });
});

describe('La barre de lecture — prise et mouvement réduit (#21530)', () => {
  test('la piste se prend sur 44 px : 32 de bande et 6 de chaque côté', () => {
    const grip = blockOf(TRANSPORT, '.media-transport-track::before');
    expect(grip).toContain("content: ''");
    expect(grip).toContain('inset-block: -6px');
    expect(grip).toContain('inset-inline: 0');
  });

  test("sous mouvement réduit, le saut de 10 s garde un fondu d'opacité, sans échelle", () => {
    const reduced = reducedOf(TRANSPORT);
    expect(reduced).not.toMatch(/\.media-viewer-seek-pulse\s*\{[^}]*animation: none/);
    expect(reduced).not.toMatch(/\.media-viewer-seek-pulse,?\s*\n[^{]*\{[^}]*animation: none/);
    const pulse = blockOf(reduced, '.media-viewer-seek-pulse');
    expect(pulse).toContain('animation-name: media-viewer-seek-fade');
    expect(pulse).toContain('--reduced-fade: 150ms');
    const fade = TRANSPORT.slice(TRANSPORT.indexOf('@keyframes media-viewer-seek-fade'));
    expect(fade.slice(0, fade.indexOf('@media'))).not.toContain('transform');
    expect(fade).toContain('opacity: 0.9');
  });
});
