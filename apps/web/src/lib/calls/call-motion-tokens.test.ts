import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'bun:test';

import { MEESHY_MOTION_REDUCED_MS } from '@/components/kit/meeshy-motion';

import { BUBBLE_SETTLE_TRANSITION } from './call-bubble';
import { STOW_REDUCED_MS } from './call-pill-motion';

/**
 * L'APPEL BOUGE SUR LES JETONS MEESHY (#21935) — la pilule, la scène, les
 * rails, ma vignette, la bulle, les compagnons, l'anneau qui sonne et le
 * carrousel citent `--motion-*` ou `meeshyMotionRecipe`, jamais une courbe
 * écrite à la main. Le ressort d'iOS (`disclosureAnimation`, 0,35 / 0,85) est
 * `rise` ; celui des coins (0,35 / 0,75) est `morph` ; le glissé de la bulle
 * (0,5 / 0,82) est `travel`.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
const HAND_CURVE = 'cubic-bezier(0.2, 0.9, 0.3, 1)';

describe('la pilule et la scène montent sur rise', () => {
  test('le moteur de la pilule et celui de la scène ne réécrivent plus la courbe', () => {
    for (const path of ['./pill-motion-engine.ts', './stage-flip-engine.ts']) {
      expect({ path, hand: source(path).includes(HAND_CURVE) }).toEqual({ path, hand: false });
      expect({ path, rise: source(path).includes("meeshyMotionRecipe('rise'") }).toEqual({ path, rise: true });
    }
  });

  test('la feuille de l’appel cite --motion-rise pour ses entrées, ses rangements et ses feuilles', () => {
    const css = source('../../styles/call-motion.css');
    expect(css.includes(HAND_CURVE)).toBe(false);
    expect(css).toContain('var(--motion-rise)');
  });

  test('le fondu court de l’appel est celui du kit', () => {
    expect(STOW_REDUCED_MS).toBe(MEESHY_MOTION_REDUCED_MS);
    const arrives = source('../../components/call-arrives.tsx');
    expect(arrives).toContain("meeshyMotionRecipe('rise'");
    expect(arrives).not.toMatch(/\? 150 : 260/);
  });

  test('l’écran d’appel charge la table des mouvements', () => {
    expect(source('../../components/call-screen.tsx')).toContain("import '@/styles/kit-motion.css';");
  });
});

describe('chaque geste de l’appel suit son jeton', () => {
  test('les rails sortent sur rise, sans durée ni courbe écrites', () => {
    const rails = source('../../components/call-rails.tsx');
    expect(rails).not.toContain('duration-300 ease-out');
    expect(rails).toContain('var(--motion-rise-duration) var(--motion-rise)');
  });

  test('ma vignette rejoint son coin et change de palier sur morph', () => {
    expect(source('../../components/call-duo-corner.tsx')).toContain("meeshyMotionRecipe('morph'");
    const css = source('../../styles/call-motion.css');
    const corner = css.slice(css.indexOf('[data-call-corner-frame] {'), css.indexOf('@media', css.indexOf('[data-call-corner-frame] {')));
    expect(corner).not.toContain('0.3s ease-out');
    expect(corner).toContain('transition: scale var(--motion-morph-duration) var(--motion-morph)');
  });

  test('la bulle glisse jusqu’à son bord sur travel', () => {
    expect(BUBBLE_SETTLE_TRANSITION).toBe('translate var(--motion-travel-duration) var(--motion-travel)');
  });

  test('le bloc des compagnons change de coin par transform, jamais par left', async () => {
    const companions = source('../../components/call-effects-companions.tsx');
    expect(companions).not.toContain('transition-[left');
    expect(companions).toContain('var(--motion-morph-duration) var(--motion-morph)');
    const ratchet: string = '../../../scripts/check-animated-properties.mjs';
    const { KNOWN_GEOMETRY_ANIMATIONS } = (await import(ratchet)) as { readonly KNOWN_GEOMETRY_ANIMATIONS: Readonly<Record<string, readonly string[]>> };
    expect(Object.keys(KNOWN_GEOMETRY_ANIMATIONS)).not.toContain('components/call-effects-companions.tsx');
  });

  test('ce qui sonne bat au pouls du kit', () => {
    for (const path of ['../../components/call-portrait.tsx', '../../components/call-people-sheet.tsx']) {
      const text = source(path);
      expect({ path, tailwind: /animate-(ping|pulse)\b/.test(text) }).toEqual({ path, tailwind: false });
      expect({ path, kit: text.includes('kit-motion-pulse var(--motion-pulse-duration) var(--motion-pulse) infinite') }).toEqual({ path, kit: true });
    }
  });

  test('l’élément choisi du carrousel grandit sur morph et s’éclaire sur rise', () => {
    const carousel = source('../../components/call-mode-carousel.tsx');
    expect(carousel).not.toContain('transition-[scale,opacity] duration-200');
    expect(carousel).toContain('scale var(--motion-morph-duration) var(--motion-morph), opacity var(--motion-rise-duration) var(--motion-rise)');
  });
});
