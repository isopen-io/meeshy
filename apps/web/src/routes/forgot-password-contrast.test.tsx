import { beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { loadAccountRecoveryCatalog } from '@/lib/i18n-account-recovery-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { kitMount } from '@/test-support/kit-mount';

import { loadIosSchemes, resolveColor, wcagContrastRatio, type RGBA } from '../../scripts/lib/glass-contrast.mjs';
import ForgotPasswordScreen from './forgot-password';

/**
 * LES ONGLETS « EMAIL » ET « TÉLÉPHONE » SE LISENT EN CLAIR ET EN SOMBRE (#6650) — mesuré depuis les jetons et la
 * feuille du kit, avec le ton que l'écran RÉEL demande : l'encre au repos sur sa piste, posée sur la page puis sur le
 * halo d'ambiance à son plus fort ; l'encre choisie sur sa pastille.
 */
const { mount } = kitMount();
const AA = 4.5;
const HALO = 'color-mix(in srgb, var(--ios-indigo-500) 18%, transparent)';
const CSS = readFileSync(join(import.meta.dirname, '../styles/kit-segmented.css'), 'utf8');

const declarationsOf = (selector: string): Record<string, string> => {
  const start = CSS.indexOf(`${selector} {`);
  if (start === -1) return {};
  const block = CSS.slice(start, CSS.indexOf('}', start));
  return Object.fromEntries([...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/gu)].map((match) => [match[1] ?? '', (match[2] ?? '').trim()]));
};

const over = (top: RGBA, bottom: RGBA): RGBA => {
  const channel = (key: 'r' | 'g' | 'b') => top[key] * top.a + bottom[key] * (1 - top.a);
  return { r: channel('r'), g: channel('g'), b: channel('b'), a: 1 };
};

const ratiosOf = (tone: string, scheme: 'light' | 'dark') => {
  const vars = { ...loadIosSchemes()[scheme], ...declarationsOf('.kit-seg'), ...declarationsOf(`.kit-seg[data-tone='${tone}']`) };
  const color = (value: string) => resolveColor(value, vars);
  const page = color('var(--ios-surface)');
  const resting = [page, over(color(HALO), page)].map((ground) => wcagContrastRatio(color('var(--kit-seg-ink)'), over(color('var(--kit-seg-track)'), ground)));
  return { resting: Math.min(...resting), chosen: wcagContrastRatio(color('var(--kit-seg-current-ink)'), color('var(--kit-seg-pill)')) };
};

const servedTone = (): string => mount(<ForgotPasswordScreen />).querySelector('.kit-seg')?.getAttribute('data-tone') ?? '';

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadAccountRecoveryCatalog('fr')]);
});

describe('les onglets de « Mot de passe oublié »', () => {
  for (const [name, scheme] of [['clair', 'light'], ['sombre', 'dark']] as const) {
    test(`en ${name}, l’onglet au repos et l’onglet choisi tiennent AA`, () => {
      const { resting, chosen } = ratiosOf(servedTone(), scheme);
      expect(resting).toBeGreaterThanOrEqual(AA);
      expect(chosen).toBeGreaterThanOrEqual(AA);
    });
  }

  test('le défaut rejoué : le ton d’un média, sur la page claire, reste sous AA', () => {
    expect(ratiosOf('media', 'light').resting).toBeLessThan(AA);
  });
});
