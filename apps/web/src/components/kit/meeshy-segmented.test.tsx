import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { installHapticsDriver } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { MeeshySegmented, type MeeshySegmentedOption, type MeeshySegmentedProps } from './meeshy-segmented';

const APP = fileURLToPath(new URL('../../../', import.meta.url));
const css = readFileSync(join(APP, 'src', 'styles', 'kit-segmented.css'), 'utf8');

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/kit' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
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

  test('ne fait glisser que la transformation de la pastille', () => {
    const transitions = css.match(/transition:\s*[^;]+;/g) ?? [];
    expect(transitions.every((line) => line.includes('transform') || line.includes('none'))).toBe(true);
  });
});
