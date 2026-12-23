import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { installHapticsDriver } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { contrastRatio, mixHex } from './kit-color';
import { MeeshySegmented, MeeshySegmentedPages, type MeeshySegmentedOption, type MeeshySegmentedProps } from './meeshy-segmented';
import { stubReducedMotion } from '../../test-support/match-media';
import type { RendreGlobal } from '../../test-support/global-patch';

const APP = fileURLToPath(new URL('../../../', import.meta.url));
const css = readFileSync(join(APP, 'src', 'styles', 'kit-segmented.css'), 'utf8');

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

type AnimateCall = { readonly element: Element; readonly keyframes: readonly Keyframe[]; readonly duration: number };

const animateCalls: AnimateCall[] = [];
const finishedListened: { value: boolean }[] = [];
let reducedMotion = false;
let rendreMouvement: RendreGlobal | undefined;
let originalAnimate: typeof Element.prototype.animate | undefined;

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/kit' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  originalAnimate = Element.prototype.animate;
  Element.prototype.animate = function animate(this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) {
    const duration = typeof options === 'number' ? options : Number(options?.duration ?? 0);
    animateCalls.push({ element: this, keyframes: Array.isArray(keyframes) ? keyframes : [], duration });
    const finished = Promise.resolve();
    const listened = { value: false };
    finishedListened.push(listened);
    const observe = <R,>(run: () => Promise<R>): Promise<R> => {
      listened.value = true;
      return run();
    };
    const watched = Object.assign(finished, {
      then: (...args: Parameters<Promise<void>['then']>) => observe(() => Promise.prototype.then.apply(finished, args)),
      catch: (...args: Parameters<Promise<void>['catch']>) => observe(() => Promise.prototype.catch.apply(finished, args)),
    });
    return { cancel() {}, finished: watched } as unknown as Animation;
  };
  rendreMouvement = stubReducedMotion(() => reducedMotion);
});

afterAll(async () => {
  rendreMouvement?.();
  if (originalAnimate !== undefined) Element.prototype.animate = originalAnimate;
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

const unmount = (): void => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
};

afterEach(() => {
  unmount();
  installHapticsDriver(null);
  animateCalls.length = 0;
  finishedListened.length = 0;
  reducedMotion = false;
});

const mount = (element: ReactElement): HTMLElement => {
  unmount();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  mounted = { container, root };
  return container;
};

const track = (container: HTMLElement): HTMLElement => {
  const found = container.querySelector<HTMLElement>('[role="radiogroup"], [role="tablist"]');
  if (found === null) throw new Error('piste absente');
  return found;
};

const segments = (container: HTMLElement): readonly HTMLButtonElement[] => Array.from(container.querySelectorAll<HTMLButtonElement>('button'));

const at = (container: HTMLElement, index: number): HTMLButtonElement => {
  const found = segments(container)[index];
  if (found === undefined) throw new Error(`segment ${index} absent`);
  return found;
};

const options = (count: number): readonly MeeshySegmentedOption<string>[] =>
  Array.from({ length: count }, (_, index) => ({ id: `o${index}`, title: `Option ${index}` }));

const trio = (): readonly MeeshySegmentedOption<string>[] => [
  { id: 'translated', title: 'Traduit', label: 'Version traduite' },
  { id: 'original', title: 'Original' },
  { id: 'both', title: 'Les deux' },
];

const played: string[] = [];

const withHaptics = (): void => {
  played.length = 0;
  installHapticsDriver({
    cue: (name) => {
      played.push(name);
      return true;
    },
    pattern: () => true,
  });
};

const press = (element: HTMLButtonElement): void => {
  act(() => {
    element.click();
  });
};

const pressKey = (element: HTMLElement, key: string): void => {
  act(() => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
};

const harness = (props: Partial<MeeshySegmentedProps<string>> & { readonly onChange?: (value: string) => void }): HTMLElement => {
  const { onChange = () => undefined, ...rest } = props;
  return mount(<MeeshySegmented<string> label="Lissage" value="o0" options={options(2)} onChange={onChange} {...rest} />);
};

describe('MeeshySegmented', () => {
  test('ne rend rien hors de deux à quatre options, pas même la piste', () => {
    const one = mount(<MeeshySegmented label="Un" value="o0" options={options(1)} onChange={() => undefined} />);
    expect(one.querySelector('[role="radiogroup"]')).toBeNull();
    const five = mount(<MeeshySegmented label="Cinq" value="o0" options={options(5)} onChange={() => undefined} />);
    expect(five.querySelector('[role="radiogroup"]')).toBeNull();
  });

  test('porte un groupe radio nommé, un radio par segment, et seul le courant est coché', () => {
    const container = mount(<MeeshySegmented label="Ajuster" value="original" options={trio()} onChange={() => undefined} />);
    expect(track(container).getAttribute('aria-label')).toBe('Ajuster');
    const checked = segments(container).map((segment) => [segment.getAttribute('role'), segment.getAttribute('aria-checked')]);
    expect(checked).toEqual([
      ['radio', 'false'],
      ['radio', 'true'],
      ['radio', 'false'],
    ]);
  });

  test('en rôle onglets, chaque segment est un tab avec aria-selected et aria-controls', () => {
    const tabs = [
      { id: 'a', title: 'Effets', controls: 'panel-a' },
      { id: 'b', title: 'Filtres', controls: 'panel-b' },
    ];
    const container = mount(<MeeshySegmented role="tabs" label="Vue" value="b" options={tabs} onChange={() => undefined} />);
    expect(track(container).getAttribute('role')).toBe('tablist');
    expect(segments(container).map((segment) => segment.getAttribute('role'))).toEqual(['tab', 'tab']);
    expect(segments(container).map((segment) => segment.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    expect(segments(container)[0]?.getAttribute('aria-controls')).toBe('panel-a');
  });

  test('une étiquette d’option remplace le titre pour l’accessibilité, et labelledBy nomme le groupe', () => {
    const container = mount(<MeeshySegmented labelledBy="heading-id" value="translated" options={trio()} onChange={() => undefined} />);
    expect(track(container).getAttribute('aria-labelledby')).toBe('heading-id');
    expect(track(container).getAttribute('aria-label')).toBeNull();
    expect(segments(container)[0]?.getAttribute('aria-label')).toBe('Version traduite');
    expect(segments(container)[1]?.getAttribute('aria-label')).toBeNull();
  });

  test('un toucher sur un segment non courant change la sélection et joue un léger retour', () => {
    withHaptics();
    const changes: string[] = [];
    const container = harness({ value: 'o0', options: options(3), onChange: (value) => changes.push(value) });
    press(at(container, 2));
    expect(changes).toEqual(['o2']);
    expect(played).toEqual(['light']);
  });

  test('un toucher sur le segment courant ne rend ni rappel ni retour', () => {
    withHaptics();
    const changes: string[] = [];
    const container = harness({ value: 'o1', options: options(3), onChange: (value) => changes.push(value) });
    press(at(container, 1));
    expect(changes).toEqual([]);
    expect(played).toEqual([]);
  });

  test('désactivé : aucun segment n’accepte le toucher, ni rappel ni retour', () => {
    withHaptics();
    const changes: string[] = [];
    const container = harness({ value: 'o0', options: options(2), disabled: true, onChange: (value) => changes.push(value) });
    expect(segments(container).every((segment) => segment.disabled)).toBe(true);
    expect(track(container).getAttribute('aria-disabled')).toBe('true');
    press(at(container, 1));
    expect(changes).toEqual([]);
    expect(played).toEqual([]);
  });

  test('une seule tabulation : le segment courant est l’arrêt, ou le premier sans sélection', () => {
    const container = harness({ value: 'o1', options: options(3) });
    expect(segments(container).map((segment) => segment.tabIndex)).toEqual([-1, 0, -1]);
    const none = harness({ value: 'absent', options: options(3) });
    expect(segments(none).map((segment) => segment.tabIndex)).toEqual([0, -1, -1]);
  });

  test('les flèches suivent le voisin, bouclent, et sélectionnent en déplaçant le focus', () => {
    const changes: string[] = [];
    const container = harness({ value: 'o2', options: options(3), onChange: (value) => changes.push(value) });
    pressKey(at(container, 2), 'ArrowRight');
    expect(changes).toEqual(['o0']);
    expect(document.activeElement).toBe(segments(container)[0]);
  });

  test('en RTL la flèche droite recule d’un segment', () => {
    const changes: string[] = [];
    const rtl = mount(
      <div dir="rtl">
        <MeeshySegmented label="Sens" value="o1" options={options(3)} onChange={(value) => changes.push(value)} />
      </div>,
    );
    pressKey(at(rtl, 1), 'ArrowRight');
    expect(changes).toEqual(['o0']);
  });

  test('Début et Fin vont aux bornes sans boucler', () => {
    const changes: string[] = [];
    const container = harness({ value: 'o1', options: options(4), onChange: (value) => changes.push(value) });
    pressKey(at(container, 1), 'End');
    pressKey(at(container, 1), 'Home');
    expect(changes).toEqual(['o3', 'o0']);
  });

  test('l’appui d’un segment non courant se marque sans changer la sélection', () => {
    const container = harness({ value: 'o0', options: options(3), pressed: 'o2' });
    expect(segments(container).map((segment) => segment.hasAttribute('data-pressed'))).toEqual([false, false, true]);
    const onCurrent = harness({ value: 'o0', options: options(3), pressed: 'o0' });
    expect(segments(onCurrent).map((segment) => segment.hasAttribute('data-pressed'))).toEqual([false, false, false]);
  });
});

describe('MeeshySegmented feuille de style', () => {
  test('porte ses couleurs et ses rayons par jetons, sans verre ni valeur en dur', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\b(rgb|hsl)a?\(/);
    expect(css).not.toMatch(/backdrop-filter/);
    expect(css).toMatch(/var\(--ios-radius-xl\)/);
    expect(css).toMatch(/var\(--ios-font-subhead\)/);
  });

  test('n’anime que la transformation et l’opacité, sans transition de géométrie', () => {
    expect(css).not.toMatch(/transition\s*:/);
    const frames = css.match(/@keyframes[^{]+\{([^@]*)\}/g) ?? [];
    expect(frames.length).toBe(2);
    const animated = frames.flatMap((block) => Array.from(block.matchAll(/([a-z-]+)\s*:/g), (match) => match[1]));
    expect(animated.every((property) => property === 'opacity' || property === 'transform')).toBe(true);
  });

  test('les contrastes du § 5 se recalculent depuis les jetons', () => {
    const tokens = readFileSync(join(APP, '..', '..', 'packages', 'design-tokens', 'ios.css'), 'utf8');
    const hex = (name: string): string => {
      const found = tokens.match(new RegExp(`--ios-${name}:\\s*(#[0-9a-fA-F]{6})`));
      if (found?.[1] === undefined) throw new Error(`jeton ${name} absent`);
      return found[1];
    };
    expect(contrastRatio(hex('indigo-950'), hex('on-media'))).toBeGreaterThanOrEqual(15.9);
    const track = mixHex(hex('on-media'), hex('surface'), 0.1);
    expect(contrastRatio(hex('on-media'), track)).toBeGreaterThanOrEqual(12.4);
  });
});

const lay = (container: HTMLElement, tops: readonly number[] = []): void => {
  segments(container).forEach((segment, index) => {
    const top = tops[index] ?? 4;
    segment.getBoundingClientRect = () => ({ left: index * 100, right: (index + 1) * 100, top, bottom: top + 36, width: 100, height: 36, x: index * 100, y: top, toJSON: () => ({}) }) as DOMRect;
  });
};

const pointer = (element: HTMLElement, type: string, clientX: number): void => {
  act(() => {
    element.dispatchEvent(new PointerEvent(type, { clientX, clientY: 20, pointerId: 1, button: 0, bubbles: true, cancelable: true }));
  });
};

const shownIndex = (container: HTMLElement): number => segments(container).findIndex((segment) => segment.hasAttribute('data-shown'));

describe('MeeshySegmented, le glissé sur la piste (#19606)', () => {
  test('la pastille suit la face sous le doigt, le relâcher la choisit une fois, avec un léger retour', () => {
    withHaptics();
    const changes: string[] = [];
    const container = harness({ value: 'o0', options: options(3), onChange: (value) => changes.push(value) });
    lay(container);
    pointer(at(container, 0), 'pointerdown', 50);
    pointer(at(container, 0), 'pointermove', 150);
    expect(shownIndex(container)).toBe(1);
    expect(at(container, 0).getAttribute('aria-checked')).toBe('true');
    pointer(at(container, 0), 'pointermove', 280);
    expect(shownIndex(container)).toBe(2);
    pointer(at(container, 2), 'pointerup', 280);
    press(at(container, 2));
    expect(changes).toEqual(['o2']);
    expect(played).toEqual(['light']);
    expect(shownIndex(container)).toBe(0);
  });

  test('un mouvement sous le seuil reste un toucher', () => {
    const changes: string[] = [];
    const container = harness({ value: 'o0', options: options(3), onChange: (value) => changes.push(value) });
    lay(container);
    pointer(at(container, 1), 'pointerdown', 150);
    pointer(at(container, 1), 'pointermove', 153);
    expect(shownIndex(container)).toBe(0);
    pointer(at(container, 1), 'pointerup', 153);
    press(at(container, 1));
    expect(changes).toEqual(['o1']);
  });

  test('désactivé ou replié en rangées, le glissé ne vise aucune face', () => {
    const changes: string[] = [];
    const off = harness({ value: 'o0', options: options(3), disabled: true, onChange: (value) => changes.push(value) });
    lay(off);
    pointer(track(off), 'pointerdown', 50);
    pointer(track(off), 'pointermove', 250);
    pointer(track(off), 'pointerup', 250);
    const folded = harness({ value: 'o0', options: options(3), onChange: (value) => changes.push(value) });
    lay(folded, [4, 4, 44]);
    pointer(at(folded, 0), 'pointerdown', 50);
    pointer(at(folded, 0), 'pointermove', 250);
    expect(shownIndex(folded)).toBe(0);
    pointer(at(folded, 0), 'pointerup', 250);
    expect(changes).toEqual([]);
  });
});

describe('MeeshySegmented, la pastille voyage en goutte', () => {
  const rerender = (value: string): void => {
    act(() => mounted?.root.render(<MeeshySegmented<string> label="Gras" value={value} options={STABLE} onChange={() => undefined} />));
  };

  const STABLE = options(3);

  test('un changement fait voyager la pastille par transformation seule, sous le ressort morph', () => {
    mount(<MeeshySegmented<string> label="Gras" value="o0" options={STABLE} onChange={() => undefined} />);
    rerender('o2');
    const pill = mounted?.container.querySelector('.kit-seg__pill');
    const calls = animateCalls.filter((call) => call.element === pill);
    expect(calls.length).toBe(1);
    expect(calls[0]?.duration).toBe(420);
    expect(calls[0]?.keyframes.length).toBeGreaterThan(2);
    expect(calls[0]?.keyframes.every((frame) => typeof frame.transform === 'string' && !('width' in frame) && !('left' in frame))).toBe(true);
  });

  test('une goutte interrompue n’échoue pas en silence : la fin de chaque mouvement est écoutée', () => {
    mount(<MeeshySegmented<string> label="Gras" value="o0" options={STABLE} onChange={() => undefined} />);
    rerender('o2');
    rerender('o1');
    reducedMotion = true;
    rerender('o0');
    expect(finishedListened.length).toBe(3);
    expect(finishedListened.every((listened) => listened.value)).toBe(true);
  });

  test('sous « réduire les animations », la pastille paraît en fondu sur place', () => {
    reducedMotion = true;
    mount(<MeeshySegmented<string> label="Gras" value="o0" options={STABLE} onChange={() => undefined} />);
    rerender('o1');
    const pill = mounted?.container.querySelector('.kit-seg__pill');
    const calls = animateCalls.filter((call) => call.element === pill);
    expect(calls.length).toBe(1);
    expect(calls[0]?.keyframes.every((frame) => frame.transform === undefined && frame.opacity !== undefined)).toBe(true);
  });

  test('changer la sélection ne re-rend pas le segment non concerné', () => {
    const reads = new Map<string, number>();
    const counted = (id: string, title: string): MeeshySegmentedOption<string> => ({
      id,
      get title() {
        reads.set(id, (reads.get(id) ?? 0) + 1);
        return title;
      },
    });
    const trioCounted = [counted('a', 'Fin'), counted('b', 'Normal'), counted('c', 'Gras')];
    mount(<MeeshySegmented<string> label="Gras" value="a" options={trioCounted} onChange={() => undefined} />);
    const before = reads.get('c');
    act(() => mounted?.root.render(<MeeshySegmented<string> label="Gras" value="b" options={trioCounted} onChange={() => undefined} />));
    expect(reads.get('c')).toBe(before);
    expect((reads.get('a') ?? 0) > 0 && (reads.get('b') ?? 0) > 0).toBe(true);
  });
});

describe('MeeshySegmented, glyphe de tête', () => {
  test('le glyphe est muet pour l’accessibilité, et le courant porte sa variante pleine', () => {
    const faces = [
      { id: 'v', title: 'Vitrine', icon: <i data-glyph="v-line" />, currentIcon: <i data-glyph="v-fill" /> },
      { id: 'l', title: 'Liens', icon: <i data-glyph="l-line" />, currentIcon: <i data-glyph="l-fill" /> },
    ];
    const container = mount(<MeeshySegmented label="Faces" value="v" options={faces} onChange={() => undefined} />);
    const glyphs = Array.from(container.querySelectorAll('[data-glyph]')).map((glyph) => glyph.getAttribute('data-glyph'));
    expect(glyphs).toEqual(['v-fill', 'l-line']);
    expect(Array.from(container.querySelectorAll('.kit-seg__glyph')).every((glyph) => glyph.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(at(container, 0).textContent).toBe('Vitrine');
  });
});

describe('MeeshySegmentedPages', () => {
  const ORDER = ['vitrine', 'liens', 'actions'] as const;

  const pages = (selection: string) => (
    <MeeshySegmentedPages selection={selection} order={ORDER}>
      {(id) => <p data-page={id}>{id}</p>}
    </MeeshySegmentedPages>
  );

  const shown = (container: HTMLElement) =>
    Array.from(container.querySelectorAll<HTMLElement>('.kit-seg-pages__page')).map((page) => [
      page.querySelector('[data-page]')?.getAttribute('data-page'),
      page.getAttribute('data-phase'),
      page.getAttribute('data-travel'),
      page.getAttribute('aria-hidden'),
    ]);

  test('au repos, seule la page choisie est montée, sans mouvement', () => {
    const container = mount(pages('liens'));
    expect(shown(container)).toEqual([['liens', null, null, null]]);
  });

  test('vers une option plus loin, la page avance ; vers une plus proche, elle recule ; la page quittée sort et se démonte', async () => {
    reducedMotion = true;
    const container = mount(pages('vitrine'));
    act(() => mounted?.root.render(pages('actions')));
    expect(shown(container)).toEqual([
      ['vitrine', 'exit', 'forward', 'true'],
      ['actions', 'enter', 'forward', null],
    ]);
    act(() => mounted?.root.render(pages('liens')));
    expect(shown(container)).toEqual([
      ['actions', 'exit', 'backward', 'true'],
      ['liens', 'enter', 'backward', null],
    ]);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    expect(shown(container)).toEqual([['liens', 'enter', 'backward', null]]);
  });

  /* LA PAGE QUITTÉE SORT AVEC L'ARBRE QU'ELLE AVAIT (#25254) : la remonter pour l'animer reconstruisait toute la Vitrine
     d'un profil — cartes, textes, images — dans le geste même du toucher (BUTTON.onclick de 122 ms, processeur ÷4). */
  test('la page quittée n’est pas remontée pour sortir, ni la page rappelée pendant sa sortie', () => {
    reducedMotion = true;
    const container = mount(pages('vitrine'));
    const vitrine = container.querySelector('[data-page="vitrine"]');
    act(() => mounted?.root.render(pages('actions')));
    expect(container.querySelector('[data-page="vitrine"]')).toBe(vitrine);
    const actions = container.querySelector('[data-page="actions"]');
    act(() => mounted?.root.render(pages('vitrine')));
    expect(shown(container)).toEqual([
      ['actions', 'exit', 'backward', 'true'],
      ['vitrine', 'enter', 'backward', null],
    ]);
    expect(container.querySelector('[data-page="vitrine"]')).toBe(vitrine);
    expect(container.querySelector('[data-page="actions"]')).toBe(actions);
  });
});

describe('MeeshySegmented, une pastille se désigne par ses attributs', () => {
  test('les attributs data d’une option sont posés sur son segment, et seulement le sien', () => {
    const container = mount(
      <MeeshySegmented
        role="tabs"
        value="a"
        onChange={() => {}}
        options={[
          { id: 'a', title: 'A', marker: { name: 'data-face', value: 'a' } },
          { id: 'b', title: 'B' },
        ]}
      />,
    );
    expect(segments(container).map((segment) => segment.getAttribute('data-face'))).toEqual(['a', null]);
  });
});
