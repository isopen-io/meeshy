import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';

import { MeeshyGlassScope } from './meeshy-glass-tone';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { MeeshyLabeledSlider, MeeshySliderTrack, type MeeshyLabeledSliderProps } from './meeshy-labeled-slider';
import { labeledSliderRecipe } from './meeshy-labeled-slider-recipe';

const APP = fileURLToPath(new URL('../../../', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const css = readFileSync(join(APP, 'src', 'styles', 'kit-labeled-slider.css'), 'utf8');
const vectors = JSON.parse(readFileSync(join(ROOT, 'docs', 'product', 'kit', 'K05-MeeshyLabeledSlider.vectors.json'), 'utf8')) as {
  readonly recette: readonly {
    readonly nom: string;
    readonly tenu: boolean;
    readonly actif: boolean;
    readonly ecarte: boolean;
    readonly halo: number;
    readonly echelle: number;
    readonly contenu: number;
    readonly valeur: number;
    readonly survol?: boolean;
    readonly reduire?: boolean;
  }[];
  readonly mesures: { readonly piste: number; readonly pouce: number; readonly halo: number };
  readonly cible_minimale: { readonly web_px: number };
};

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

let cues: HapticCue[] = [];
let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/kit' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
  installHapticsDriver(null);
  cues = [];
});

const base: MeeshyLabeledSliderProps = {
  label: 'Taille',
  valueText: '40 pt',
  value: 40,
  min: 8,
  max: 80,
  step: 1,
  onChange: () => undefined,
};

const render = (element: ReactElement): HTMLDivElement => {
  // UN SECOND APPEL DÉMONTE LE PREMIER (#22147) — voir `use-media-playback.test.tsx`.
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  installHapticsDriver({
    cue: (name) => {
      cues = [...cues, name];
      return true;
    },
    pattern: () => true,
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  // LE CONTENEUR EST SUIVI AVANT LE RENDU (#22147) — voir `kit-mount.ts` :
  // un composant qui refuse (`.toThrow()`) ferait sortir `act()` par une
  // exception, laissant la racine sans aucune référence pour `afterEach`.
  mounted = { container, root };
  act(() => root.render(element));
  return container;
};

const input = (container: HTMLElement): HTMLInputElement => {
  const found = container.querySelector('input[type="range"]');
  if (!(found instanceof HTMLInputElement)) throw new Error('pas de curseur');
  return found;
};

describe('le nom, la valeur et l’accessibilité d’un curseur', () => {
  test('un seul élément porte le nom et la valeur annoncée ; le texte visible est masqué', () => {
    const container = render(<MeeshyLabeledSlider {...base} />);
    expect(input(container).getAttribute('aria-label')).toBe('Taille');
    expect(input(container).getAttribute('aria-valuetext')).toBe('40 pt');
    expect(container.querySelector('.kit-lsl__head')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('.kit-lsl__value')?.textContent).toBe('40 pt');
  });

  test('sans valeur visible, la valeur reste annoncée', () => {
    const container = render(<MeeshyLabeledSlider {...base} showsValue={false} />);
    expect(container.querySelector('.kit-lsl__value')).toBeNull();
    expect(input(container).getAttribute('aria-valuetext')).toBe('40 pt');
  });

  test('la remise au neutre n’existe qu’avec un neutre et un nom', () => {
    const withReset = render(<MeeshyLabeledSlider {...base} neutral={20} resetLabel="Réinitialiser" />);
    expect(input(withReset).getAttribute('aria-keyshortcuts')).toBe('Delete');
    expect(input(withReset).getAttribute('aria-description')).toBe('Réinitialiser');
    const withoutNeutral = render(<MeeshyLabeledSlider {...base} resetLabel="Réinitialiser" />);
    expect(input(withoutNeutral).hasAttribute('aria-keyshortcuts')).toBe(false);
  });

  test('la cible tactile fait 44 px de haut', () => {
    const container = render(<MeeshySliderTrack label="Taille" valueText="40 pt" value={40} min={8} max={80} onChange={() => undefined} />);
    const track = container.querySelector<HTMLElement>('.kit-lsl-track');
    expect(track?.style.blockSize).toBe(`${vectors.cible_minimale.web_px}px`);
  });

  test('la piste seule garde le nom pour l’accessibilité, sans en-tête visible', () => {
    const container = render(<MeeshySliderTrack label="Volume" valueText="70 %" value={70} min={0} max={100} onChange={() => undefined} />);
    expect(container.querySelector('.kit-lsl__head')).toBeNull();
    expect(input(container).getAttribute('aria-label')).toBe('Volume');
  });
});

describe('les gestes du pointeur', () => {
  test('le pointeur tenu marque le pouce et annonce l’édition', () => {
    const edits: boolean[] = [];
    const container = render(<MeeshyLabeledSlider {...base} onEditingChanged={(editing) => edits.push(editing)} />);
    act(() => {
      input(container).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', pointerId: 1 }));
    });
    expect(edits).toEqual([true]);
    expect(container.querySelector('[data-held]')).not.toBeNull();
    act(() => {
      input(container).dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch', pointerId: 1 }));
    });
    expect(edits).toEqual([true, false]);
    expect(container.querySelector('[data-held]')).toBeNull();
  });

  test('désactivé : le curseur ne répond pas et le pointeur ne tient rien', () => {
    const edits: boolean[] = [];
    const container = render(<MeeshyLabeledSlider {...base} disabled onEditingChanged={(editing) => edits.push(editing)} />);
    expect(input(container).disabled).toBe(true);
    act(() => {
      input(container).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', pointerId: 1 }));
    });
    expect(edits).toEqual([]);
    expect(container.querySelector('[data-held]')).toBeNull();
  });
});

const press = (target: HTMLElement, type: 'pointerdown' | 'pointerup'): void => {
  act(() => {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', pointerId: 1 }));
  });
};

const key = (target: HTMLElement, name: string): void => {
  act(() => target.focus());
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: name }));
  });
};

describe('l’édition survit à l’hôte et se rend à la disparition', () => {
  test('un hôte qui se re-rend avec une nouvelle fermeture pendant le glissé ne coupe pas l’édition', () => {
    const edits: boolean[] = [];
    const element = (value: number) => <MeeshyLabeledSlider {...base} value={value} onEditingChanged={(editing) => edits.push(editing)} />;
    const container = render(element(40));
    press(input(container), 'pointerdown');
    act(() => mounted?.root.render(element(41)));
    act(() => mounted?.root.render(element(42)));
    expect(edits).toEqual([true]);
    press(input(container), 'pointerup');
    expect(edits).toEqual([true, false]);
  });

  test('le curseur qui disparaît doigt posé rend l’édition une fois', () => {
    const edits: boolean[] = [];
    const container = render(<MeeshyLabeledSlider {...base} onEditingChanged={(editing) => edits.push(editing)} />);
    press(input(container), 'pointerdown');
    act(() => mounted?.root.unmount());
    mounted?.container.remove();
    mounted = null;
    expect(edits).toEqual([true, false]);
  });
});

describe('le clavier et la remise au neutre', () => {
  test('une flèche règle d’un pas, entourée d’une paire d’édition', () => {
    const edits: boolean[] = [];
    const values: number[] = [];
    const container = render(<MeeshyLabeledSlider {...base} onChange={(value) => values.push(value)} onEditingChanged={(editing) => edits.push(editing)} />);
    key(input(container), 'ArrowRight');
    expect(values).toEqual([41]);
    expect(edits).toEqual([true, false]);
  });

  test('en RTL, la flèche droite descend', () => {
    const values: number[] = [];
    const container = render(
      <div dir="rtl">
        <MeeshyLabeledSlider {...base} onChange={(value) => values.push(value)} />
      </div>,
    );
    key(input(container), 'ArrowRight');
    expect(values).toEqual([39]);
  });

  test('Suppr remet au neutre avec un tic', () => {
    const values: number[] = [];
    const container = render(<MeeshyLabeledSlider {...base} neutral={20} resetLabel="Réinitialiser" onChange={(value) => values.push(value)} />);
    key(input(container), 'Delete');
    expect(values).toEqual([20]);
    expect(cues).toEqual(['light']);
  });

  test('sans neutre, Suppr ne fait rien', () => {
    const values: number[] = [];
    const container = render(<MeeshyLabeledSlider {...base} onChange={(value) => values.push(value)} />);
    key(input(container), 'Delete');
    expect(values).toEqual([]);
    expect(cues).toEqual([]);
  });

  test('deux touchers sur la valeur la remettent au neutre', () => {
    const values: number[] = [];
    const edits: boolean[] = [];
    const container = render(
      <MeeshyLabeledSlider {...base} neutral={20} onChange={(value) => values.push(value)} onEditingChanged={(editing) => edits.push(editing)} />,
    );
    const value = container.querySelector<HTMLElement>('.kit-lsl__value');
    act(() => {
      value?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(values).toEqual([20]);
    expect(edits).toEqual([true, false]);
    expect(cues).toEqual(['light']);
  });

  test('sans neutre, deux touchers sur la valeur ne font rien', () => {
    const values: number[] = [];
    const container = render(<MeeshyLabeledSlider {...base} onChange={(value) => values.push(value)} />);
    act(() => {
      container.querySelector('.kit-lsl__value')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(values).toEqual([]);
  });

  test('aucun tic avec haptic none, aucun effet désactivé', () => {
    const values: number[] = [];
    const silent = render(<MeeshyLabeledSlider {...base} neutral={20} haptic="none" onChange={(value) => values.push(value)} />);
    key(input(silent), 'Delete');
    expect(values).toEqual([20]);
    expect(cues).toEqual([]);
    act(() => mounted?.root.unmount());
    const off = render(<MeeshyLabeledSlider {...base} neutral={20} disabled onChange={(value) => values.push(value)} />);
    key(input(off), 'Delete');
    act(() => {
      off.querySelector('.kit-lsl__value')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(values).toEqual([20]);
    expect(cues).toEqual([]);
  });
});

describe('le ton de l’hôte et le focus', () => {
  test('sous un ton theme, le nom et la piste prennent l’encre du thème', () => {
    const container = render(
      <MeeshyGlassScope tone="theme">
        <MeeshyLabeledSlider {...base} />
      </MeeshyGlassScope>,
    );
    expect(container.querySelector('.kit-lsl')?.getAttribute('data-tone')).toBe('theme');
    expect(container.querySelector('.kit-lsl-track')?.getAttribute('data-tone')).toBe('theme');
  });

  test('le pouce suit l’input dans le document : l’anneau de focus clavier l’atteint', () => {
    const container = render(<MeeshyLabeledSlider {...base} />);
    const thumb = container.querySelector('.kit-lsl-track__thumb');
    expect(thumb).not.toBeNull();
    expect(input(container).compareDocumentPosition(thumb as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(css).toContain('.kit-lsl-track__input:focus-visible ~ .kit-lsl-track__thumb');
  });

  test('le pouce, le remplissage et le halo sont peints de l’encre de l’hôte', () => {
    const thumbRules = [...css.matchAll(/\.kit-lsl-track__thumb[^{]*\{([^}]*)\}/g)].map((match) => match[1] ?? '').join('');
    expect(thumbRules.includes('var(--ios-on-media)')).toBe(false);
  });
});

describe('la recette en valeurs', () => {
  for (const vector of vectors.recette) {
    test(`${vector.nom} suit la fiche`, () => {
      const recipe = labeledSliderRecipe({
        isEnabled: vector.actif,
        isPressed: vector.tenu,
        isHovered: vector.survol ?? false,
        isOffNeutral: vector.ecarte,
        reduceMotion: vector.reduire ?? false,
      });
      expect(recipe.haloOpacity).toBeCloseTo(vector.halo);
      expect(recipe.thumbScale).toBeCloseTo(vector.echelle);
      expect(recipe.contentOpacity).toBeCloseTo(vector.contenu);
      expect(recipe.valueOpacity).toBeCloseTo(vector.valeur);
    });
  }
});

describe('la garde de source : aucun verre, aucune couleur ni rayon en dur', () => {
  test('la feuille de style du curseur ne pose ni verre, ni couleur littérale, ni rayon en dur', () => {
    expect(css.includes('glass')).toBe(false);
    expect(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(css)).toBe(false);
    expect(/border-radius:\s*\d+px/.test(css)).toBe(false);
  });

  test('le composant ne pose pas de verre et ne transporte aucune couleur littérale', () => {
    const source = readFileSync(join(APP, 'src', 'components', 'kit', 'meeshy-labeled-slider.tsx'), 'utf8');
    expect(source.includes('meeshy-glass-surface')).toBe(false);
    expect(/#[0-9a-fA-F]{6}\b/.test(source)).toBe(false);
  });

  test('aucune animation hors transform dans la feuille du curseur', () => {
    const transitions = [...css.matchAll(/transition:\s*([^;]+);/g)].map((match) => match[1] ?? '');
    expect(transitions.every((value) => value === 'none' || value.split(',').every((part) => /^\s*(transform|opacity)\b/.test(part)))).toBe(true);
    expect(vectors.mesures.piste).toBe(4);
    expect(vectors.mesures.pouce).toBe(20);
  });
});
