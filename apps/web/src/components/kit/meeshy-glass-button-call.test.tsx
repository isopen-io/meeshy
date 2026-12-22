import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { loadColorAliasMap, loadIosSchemes, resolveColor, wcagContrastRatio, type RGBA } from '../../../scripts/lib/glass-contrast.mjs';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { MEESHY_GLASS_BUTTON_KINDS, MEESHY_GLASS_BUTTON_SIZES, MeeshyGlassButton, MeeshyGlassButtonFace, meeshyGlassButtonRecipe, meeshyGlassButtonStyle } from './meeshy-glass-button';

/**
 * Les deux extensions WEB du K02 que l'appel entrant demande (#25577) : le disque de 68 px de la rangée
 * Refuser · « Sans vidéo » · Accepter, et la tenue pleine de confirmation (Accepter, Réessayer) au vert
 * sémantique de succès. Les vecteurs de parité ne les portent pas : ce sont des extensions, comme 56 · 60 · 64.
 */

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const vectors = JSON.parse(readFileSync(join(ROOT, 'docs', 'product', 'kit', 'K02-MeeshyGlassButton.vectors.json'), 'utf8')) as {
  readonly contrast: { readonly glyphMin: number };
};

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/kit' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const render = (element: Parameters<ReturnType<typeof createRoot>['render']>[0]): HTMLElement => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(element));
  const node = container.querySelector<HTMLElement>('.kit-btn');
  if (node === null) throw new Error('aucun disque rendu');
  const clone = node.cloneNode(true) as HTMLElement;
  act(() => root.unmount());
  container.remove();
  return clone;
};

const Glyph = () => <svg viewBox="0 0 10 10" />;

describe('le disque de 68 px de l’appel entrant', () => {
  test('68 : disque 68, glyphe 30, la cible est le disque lui-même', () => {
    const recipe = meeshyGlassButtonRecipe({ kind: 'normal', size: 68 });
    expect([recipe.diameter, recipe.glyphSize, recipe.targetSide, recipe.hitSlack]).toEqual([68, 30, 68, 0]);
  });

  test('68 est une extension du web : les quatre diamètres de la planche ne changent pas', () => {
    expect([...MEESHY_GLASS_BUTTON_SIZES]).toEqual([36, 40, 44, 48]);
  });

  test('la face pose son diamètre et sa taille de glyphe', () => {
    const node = render(<MeeshyGlassButtonFace glyph={<Glyph />} size={68} />);
    expect(node.style.getPropertyValue('--kit-btn-d')).toBe('68px');
    expect(node.style.getPropertyValue('--kit-btn-glyph')).toBe('30px');
    expect(node.style.getPropertyValue('--kit-btn-slack')).toBe('0px');
  });
});

describe('la tenue de confirmation, au vert de succès', () => {
  test('un fond plein, sans verre ni ombre, au jeton sémantique de succès', () => {
    const recipe = meeshyGlassButtonRecipe({ kind: 'confirm', size: 68 });
    expect(recipe.glass).toBe('none');
    expect(recipe.fill).toBe('green');
    expect(recipe.shadow).toBeNull();
    expect(recipe.attributes).toEqual({ 'data-kit-btn-kind': 'confirm', 'data-kit-btn-glass': 'none', 'data-kit-solid': '' });
    expect(meeshyGlassButtonStyle({ kind: 'confirm', size: 68 })).toMatchObject({ '--kit-btn-fill': 'var(--ios-success)' });
  });

  test('il tient son plein comme le rouge, et répond au doigt par le voile', () => {
    const rest = meeshyGlassButtonRecipe({ kind: 'confirm', size: 60 });
    const pressed = meeshyGlassButtonRecipe({ kind: 'confirm', size: 60, isPressed: true });
    const hovered = meeshyGlassButtonRecipe({ kind: 'confirm', size: 60, isHovered: true });
    const red = (state: { readonly isPressed?: boolean; readonly isHovered?: boolean }) => meeshyGlassButtonRecipe({ kind: 'destructive', size: 60, ...state });
    expect([rest.fillOpacity, pressed.fillOpacity, hovered.fillOpacity]).toEqual([red({}).fillOpacity, red({ isPressed: true }).fillOpacity, red({ isHovered: true }).fillOpacity]);
    expect([rest.pressVeilOpacity, pressed.pressVeilOpacity, hovered.pressVeilOpacity]).toEqual([0, red({ isPressed: true }).pressVeilOpacity, red({ isHovered: true }).pressVeilOpacity]);
    expect(pressed.pressVeilOpacity).toBeGreaterThan(0);
  });

  test('l’encre du glyphe est sombre : le vert de succès est un fond clair', () => {
    expect(meeshyGlassButtonRecipe({ kind: 'confirm', size: 60 }).ink).toBe('onSolid');
    expect(meeshyGlassButtonRecipe({ kind: 'confirm', size: 60, glyphTint: 'var(--ios-warning)' }).ink).toBe('onSolid');
  });

  test('le glyphe se lit sur le vert, au plancher commun du kit', () => {
    const dark = loadIosSchemes().dark;
    const aliases = loadColorAliasMap();
    const tokenOf = (cssValue: unknown): string => /var\((--[\w-]+)\)/.exec(String(cssValue))?.[1] ?? '';
    const colorOf = (token: string): RGBA => resolveColor(`var(${aliases[token] ?? token})`, dark);
    const style = meeshyGlassButtonStyle({ kind: 'confirm', size: 68 }) as Readonly<Record<string, unknown>>;
    const ratio = wcagContrastRatio(colorOf(tokenOf(style['--kit-btn-ink'])), colorOf(tokenOf(style['--kit-btn-fill'])));
    expect(ratio).toBeGreaterThanOrEqual(vectors.contrast.glyphMin);
  });

  test('confirmer est une extension du web : les quatre tenues de la planche ne changent pas', () => {
    expect([...MEESHY_GLASS_BUTTON_KINDS]).toEqual(['normal', 'active', 'destructive', 'soft']);
  });

  test('le bouton entier pose la tenue et garde son nom', () => {
    const node = render(<MeeshyGlassButton label="Réessayer" glyph={<Glyph />} kind="confirm" size={60} onPress={() => {}} />);
    expect(node.getAttribute('data-kit-btn-kind')).toBe('confirm');
    expect(node.hasAttribute('data-kit-solid')).toBe(true);
    expect(node.getAttribute('aria-label')).toBe('Réessayer');
  });
});
