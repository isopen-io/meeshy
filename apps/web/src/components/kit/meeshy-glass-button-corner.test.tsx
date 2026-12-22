import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { kitMount } from '@/test-support/kit-mount';

import { MEESHY_GLASS_BUTTON_CORNER_SIZES, MEESHY_GLASS_BUTTON_SIZES, MeeshyGlassButtonFace, meeshyGlassButtonRecipe, meeshyGlassButtonStyle } from './meeshy-glass-button';

const { mount } = kitMount();

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));

type Corner = { readonly size: string; readonly role: string; readonly diameter: number; readonly glyph: number; readonly target: number; readonly slack: number };

const corners = (JSON.parse(readFileSync(join(ROOT, 'docs', 'product', 'kit', 'K02-MeeshyGlassButton.vectors.json'), 'utf8')) as { readonly cornerSizes: readonly Corner[] }).cornerSizes;

const styleOf = (input: Parameters<typeof meeshyGlassButtonStyle>[0]): Record<string, unknown> => meeshyGlassButtonStyle(input) as Record<string, unknown>;

/**
 * LA PASTILLE D'ACTION DE 32 (#25804) — `MeeshyGlassButtonSize.s32`
 * (`MeeshyGlassButtonRecipe.swift:18`), que les vecteurs rangent sous
 * `cornerSizes`, à part des quatre diamètres partagés : un disque de 32 dans
 * une cible de 44.
 */
describe('la taille de coin', () => {
  corners.forEach((expected) =>
    test(`${expected.size} : disque ${expected.diameter}, glyphe ${expected.glyph}, cible ${expected.target}, débord ${expected.slack}`, () => {
      const recipe = meeshyGlassButtonRecipe({ kind: 'normal', size: 32 });
      expect(recipe.diameter).toBe(expected.diameter);
      expect(recipe.glyphSize).toBe(expected.glyph);
      expect(recipe.targetSide).toBe(expected.target);
      expect(recipe.hitSlack).toBe(expected.slack);
    }),
  );

  test('elle reste à part des quatre diamètres partagés', () => {
    expect([...MEESHY_GLASS_BUTTON_CORNER_SIZES]).toEqual([32]);
    expect([...MEESHY_GLASS_BUTTON_SIZES]).toEqual([36, 40, 44, 48]);
  });
});

/**
 * LE FOND D'UN DISQUE PLEIN PRIS À L'HÔTE (#25804, extension du web comme
 * `confirm`) — la barre d'enregistrement peint son annulation en rouge doux,
 * son arrêt dans sa propre encre et son envoi à l'accent : une teinte de
 * fond, pas une tenue. Sans elle, rien ne change.
 */
describe('le fond pris à l’hôte', () => {
  test('un disque plein prend le fond de l’hôte et l’encre de son glyphe', () => {
    const style = styleOf({ kind: 'soft', size: 32, fill: 'var(--ios-error-strong)', glyphTint: 'var(--ios-error-strong)' });
    expect(style['--kit-btn-fill']).toBe('var(--ios-error-strong)');
    expect(style['--kit-btn-ink']).toBe('var(--ios-error-strong)');
  });

  test('le fond garde l’opacité de la tenue', () => {
    expect(styleOf({ kind: 'soft', size: 32, fill: 'red' })['--kit-btn-fill-rest']).toBe(0.12);
    expect(styleOf({ kind: 'confirm', size: 32, fill: 'red' })['--kit-btn-fill-rest']).toBe(0.94);
  });

  test('un disque de verre nu n’a pas de fond plein : le fond de l’hôte ne s’y pose pas', () => {
    expect(styleOf({ kind: 'normal', size: 32, fill: 'red' })['--kit-btn-fill']).toBe('transparent');
  });

  test('sans fond de l’hôte, la tenue confirm garde son vert et son encre, même avec une encre de glyphe', () => {
    const style = styleOf({ kind: 'confirm', size: 44, glyphTint: 'var(--ios-warning)' });
    expect(style['--kit-btn-fill']).toBe('var(--ios-success)');
    expect(style['--kit-btn-ink']).toBe('var(--ios-indigo-950)');
  });

  test('la face monte le disque de 32 avec son fond', () => {
    const host = mount(<MeeshyGlassButtonFace glyph={<i>x</i>} kind="confirm" size={32} fill="var(--accent)" glyphTint="white" />);
    const disc = host.querySelector<HTMLElement>('.kit-btn');
    expect(disc?.style.getPropertyValue('--kit-btn-d')).toBe('32px');
    expect(disc?.style.getPropertyValue('--kit-btn-fill')).toBe('var(--accent)');
    expect(disc?.style.getPropertyValue('--kit-btn-ink')).toBe('white');
  });
});
