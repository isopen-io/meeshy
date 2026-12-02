import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { kitMount } from '@/test-support/kit-mount';

import { MeeshyProgressRing, meeshyProgressRingRecipe } from './meeshy-progress-ring';

const { mount } = kitMount();

const VECTORS = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../../../docs/product/kit/K09-MeeshyProgressRing.vectors.json', import.meta.url)), 'utf8'),
) as {
  readonly trait: readonly { readonly diametre: number; readonly trait: number; readonly rayon: number }[];
};

const ring = (container: HTMLElement): HTMLElement => {
  const found = container.querySelector<HTMLElement>('[role="progressbar"]');
  if (found === null) throw new Error('anneau absent');
  return found;
};

describe('MeeshyProgressRing — la recette en valeurs', () => {
  test('trait et rayon suivent les vecteurs de parité de la fiche', () => {
    for (const vector of VECTORS.trait) {
      const recipe = meeshyProgressRingRecipe({ progress: 0.5, diameter: vector.diametre });
      expect(recipe.stroke).toBe(vector.trait);
      expect(recipe.radius).toBe(vector.rayon);
    }
  });

  test('la fraction est bornée, un non-nombre vaut 0, une absence est indéterminée', () => {
    expect(meeshyProgressRingRecipe({ progress: 1.7, diameter: 44 }).fraction).toBe(1);
    expect(meeshyProgressRingRecipe({ progress: -0.5, diameter: 44 }).fraction).toBe(0);
    expect(meeshyProgressRingRecipe({ progress: Number.NaN, diameter: 44 }).fraction).toBe(0);
    expect(meeshyProgressRingRecipe({ progress: null, diameter: 44 }).isIndeterminate).toBe(true);
  });

  test('le chiffre n’existe pas sous 22, ni avec un centre, ni en indéterminé ; le signe dès 40', () => {
    expect(meeshyProgressRingRecipe({ progress: 0.6, diameter: 14 }).digits).toBeNull();
    expect(meeshyProgressRingRecipe({ progress: 0.6, diameter: 22 }).digits).toBe(60);
    expect(meeshyProgressRingRecipe({ progress: 0.6, diameter: 22 }).showsSign).toBe(false);
    expect(meeshyProgressRingRecipe({ progress: 0.62, diameter: 44 }).showsSign).toBe(true);
    expect(meeshyProgressRingRecipe({ progress: 0.5, diameter: 44, hasCenter: true }).digits).toBeNull();
    expect(meeshyProgressRingRecipe({ progress: null, diameter: 44 }).digits).toBeNull();
  });

  test('sous réduire les animations, le balayage ne tourne pas et la piste s’élargit sous contraste accru', () => {
    const recipe = meeshyProgressRingRecipe({ progress: null, diameter: 44, reduceMotion: true, increasedContrast: true });
    expect(recipe.sweeps).toBe(true);
    expect(recipe.spins).toBe(false);
    expect(recipe.trackOpacity).toBe(0.6);
  });
});

describe('MeeshyProgressRing — le composant', () => {
  test('un seul élément progressbar : nom, valeur déterminée et valeur dite', () => {
    const container = mount(<MeeshyProgressRing progress={0.62} label="Publication" diameter={44} />);
    const found = ring(container);
    expect(found.getAttribute('aria-label')).toBe('Publication');
    expect(found.getAttribute('aria-valuenow')).toBe('62');
    expect(found.getAttribute('aria-valuetext')).toContain('62');
  });

  test('valueText prime sur le pourcentage', () => {
    const container = mount(<MeeshyProgressRing progress={0.4} label="Envoi" valueText="2 sur 5" />);
    expect(ring(container).getAttribute('aria-valuetext')).toBe('2 sur 5');
  });

  test('indéterminé : pas de valeur numérique, valeur dite « En cours »', () => {
    const container = mount(<MeeshyProgressRing progress={null} label="Envoi" busyText="En cours" />);
    const found = ring(container);
    expect(found.hasAttribute('aria-valuenow')).toBe(false);
    expect(found.getAttribute('aria-valuetext')).toBe('En cours');
  });

  test('label absent : l’anneau sort de l’arbre d’accessibilité', () => {
    const container = mount(<MeeshyProgressRing progress={0.3} label={null} />);
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  test('un centre remplace le chiffre et reste masqué aux lecteurs', () => {
    const container = mount(
      <MeeshyProgressRing progress={0.5} label="Lecture" diameter={102}>
        <span data-centre="">▶</span>
      </MeeshyProgressRing>,
    );
    expect(container.querySelector('[data-centre]')).not.toBeNull();
    expect(container.querySelector('[data-kit-progress-ring-digits]')).toBeNull();
  });

  test('l’arc se pose sans transition sous « réduire les animations », et rejoint sa valeur sinon', () => {
    const previous = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    const stub = (matches: (query: string) => boolean) =>
      Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: (query: string) => ({ matches: matches(query) }) });
    stub((query) => query.includes('reduce'));
    const reduced = mount(<MeeshyProgressRing progress={0.5} label="Envoi" />);
    expect(reduced.querySelector('[data-kit-progress-ring-arc]')?.hasAttribute('data-animates')).toBe(false);
    stub(() => false);
    const moving = mount(<MeeshyProgressRing progress={0.5} label="Envoi" />);
    expect(moving.querySelector('[data-kit-progress-ring-arc]')?.hasAttribute('data-animates')).toBe(true);
    if (previous === undefined) Reflect.deleteProperty(window, 'matchMedia');
    else Object.defineProperty(window, 'matchMedia', previous);
  });
});
