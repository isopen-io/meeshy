import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, createRef, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { loadColorAliasMap, loadIosSchemes, loadKitGlassTones, resolveColor, wcagContrastRatio, type RGBA } from '../../../scripts/lib/glass-contrast.mjs';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import {
  MEESHY_EDGE_RAIL_DIVIDER,
  MEESHY_EDGE_RAILS_RECIPE,
  MeeshyEdgeRail,
  MeeshyEdgeRailRowFace,
  MeeshyEdgeRails,
  meeshyEdgeRailEntryCustom,
  meeshyEdgeRailEntryItem,
  type MeeshyEdgeRailEntry,
  type MeeshyEdgeRailItem,
  type MeeshyEdgeRailSpec,
  type MeeshyEdgeRailsPresentation,
  type MeeshyEdgeRailsVisibility,
} from './meeshy-edge-rails';
import {
  meeshyEdgeRailCells,
  meeshyEdgeRailCleanedEntries,
  meeshyEdgeRailLabelCoversTitle,
  meeshyEdgeRailNormalized,
  meeshyEdgeRailReadingOrder,
  meeshyEdgeRailStep,
  meeshyEdgeRailWanted,
  meeshyEdgeRailsExited,
  meeshyEdgeRailsIsAway,
  meeshyEdgeRailsIsMounted,
  meeshyEdgeRailsPresenceOf,
  meeshyEdgeRailsSettled,
  meeshyEdgeRailsWants,
  performMeeshyEdgeRailsTrigger,
} from './meeshy-edge-rails-model';

const APP = fileURLToPath(new URL('../../../', import.meta.url));
const KIT = join(APP, 'src', 'components', 'kit');
const css = readFileSync(join(APP, 'src', 'styles', 'kit-edge-rails.css'), 'utf8');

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

const restores: (() => void)[] = [];

afterEach(() => {
  unmount();
  installHapticsDriver(null);
  for (const restore of restores.splice(0).reverse()) restore();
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

const render = (element: ReactElement): void => {
  act(() => mounted?.root.render(element));
};

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const settle = (ms: number): Promise<void> => act(async () => wait(ms));

const recordHaptics = (): HapticCue[] => {
  const played: HapticCue[] = [];
  installHapticsDriver({
    cue: (name) => {
      played.push(name);
      return true;
    },
    pattern: () => true,
  });
  return played;
};

const pointer = (type: string, init: { readonly clientX?: number; readonly clientY?: number } = {}): Event => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { clientX: init.clientX ?? 0, clientY: init.clientY ?? 0, pointerType: 'touch', button: 0 });
  return event;
};

const press = (target: Element, hold = 0): Promise<void> =>
  act(async () => {
    target.dispatchEvent(pointer('pointerdown'));
    if (hold > 0) await wait(hold);
    target.dispatchEvent(pointer('pointerup'));
    (target as HTMLElement).click();
  });

const reduceMotion = (): { readonly animations: { readonly keyframes: readonly Keyframe[]; readonly duration: number }[] } => {
  const original = window.matchMedia;
  const proto = HTMLElement.prototype as unknown as { animate?: unknown };
  const hadAnimate = Object.hasOwn(proto, 'animate');
  const originalAnimate = proto.animate;
  const animations: { keyframes: readonly Keyframe[]; duration: number }[] = [];
  window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
  proto.animate = (keyframes: readonly Keyframe[], options: { readonly duration: number }) => {
    animations.push({ keyframes, duration: options.duration });
    return { finished: Promise.resolve(), cancel: () => {} };
  };
  restores.push(() => {
    window.matchMedia = original;
    if (hadAnimate) proto.animate = originalAnimate;
    else delete proto.animate;
  });
  return { animations };
};

const Glyph = () => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
    <path d="M8 0l1.8 5.2L15 7l-5.2 1.8L8 14l-1.8-5.2L1 7l5.2-1.8z" />
  </svg>
);

const ICON = <Glyph />;

const item = (id: string, extra: Partial<MeeshyEdgeRailItem> = {}): MeeshyEdgeRailItem => ({ id, label: `Ajouter ${id}`, title: id, icon: ICON, ...extra });

const itemsOf = (...ids: readonly string[]): readonly MeeshyEdgeRailEntry[] => ids.map((id) => meeshyEdgeRailEntryItem(item(id)));

const specOf = (extra: Partial<MeeshyEdgeRailSpec> = {}): MeeshyEdgeRailSpec => ({ name: 'Ce qu’on pose', entries: itemsOf('a', 'b', 'c'), ...extra });

const noop = (): void => {};

const toolbars = (container: HTMLElement): HTMLElement[] => [...container.querySelectorAll<HTMLElement>('[role="toolbar"]')];
const buttons = (container: HTMLElement): HTMLButtonElement[] => [...container.querySelectorAll<HTMLButtonElement>('button')];
const motionOf = (container: HTMLElement): HTMLElement | null => container.querySelector<HTMLElement>('.kit-rail-motion');
const dimOf = (container: HTMLElement): HTMLElement | null => container.querySelector<HTMLElement>('.kit-rail-dim');
const labeled = (width: 'regular' | 'narrow' | 'tight' = 'regular'): MeeshyEdgeRailsPresentation => ({ labeled: width });

describe('le contenu d’un rail, en valeurs', () => {
  test('les filets de tête, de queue et doublés sont retirés', () => {
    const kinds = meeshyEdgeRailCleanedEntries([MEESHY_EDGE_RAIL_DIVIDER, ...itemsOf('a'), MEESHY_EDGE_RAIL_DIVIDER, MEESHY_EDGE_RAIL_DIVIDER, ...itemsOf('b'), MEESHY_EDGE_RAIL_DIVIDER]).map((entry) => entry.kind);
    expect(kinds).toEqual(['item', 'divider', 'item']);
  });

  test('un rail sans bouton, ou sans entrée, n’existe pas', () => {
    expect(meeshyEdgeRailNormalized(null)).toBeNull();
    expect(meeshyEdgeRailNormalized(specOf({ entries: [] }))).toBeNull();
    expect(meeshyEdgeRailNormalized(specOf({ entries: [MEESHY_EDGE_RAIL_DIVIDER, MEESHY_EDGE_RAIL_DIVIDER] }))).toBeNull();
    expect(meeshyEdgeRailNormalized(specOf())?.foot).toEqual([]);
  });

  test('un rail court rangé (hidden) n’est pas voulu ; un rail vide non plus', () => {
    expect(meeshyEdgeRailWanted(specOf(), 'hidden')).toBeNull();
    expect(meeshyEdgeRailWanted(specOf(), 'dimmed')).not.toBeNull();
    expect(meeshyEdgeRailWanted(specOf({ entries: [] }), 'shown')).toBeNull();
  });

  test('l’ordre de lecture : l’en-tête, les entrées de haut en bas, le pied', () => {
    const spec = specOf({ header: 'Ajouter', entries: [...itemsOf('a'), MEESHY_EDGE_RAIL_DIVIDER, meeshyEdgeRailEntryCustom('paste'), ...itemsOf('b')], foot: [item('undo'), item('redo')] });
    expect(meeshyEdgeRailReadingOrder(spec)).toEqual(['header', 'a', 'paste', 'b', 'undo', 'redo']);
    expect(meeshyEdgeRailCells(spec).map((cell) => cell.id)).toEqual(['a', 'divider-1', 'paste', 'b']);
  });

  test('le nom accessible contient le mot court', () => {
    expect(meeshyEdgeRailLabelCoversTitle(item('Texte', { label: 'Ajouter un texte', title: 'Texte' }))).toBe(true);
    expect(meeshyEdgeRailLabelCoversTitle(item('x', { label: 'Dessiner', title: 'Texte' }))).toBe(false);
    expect(meeshyEdgeRailLabelCoversTitle({ id: 'x', label: 'Dessiner' })).toBe(true);
  });
});

describe('la présence d’un rail court', () => {
  test('absent → entrant → présent ; un rail qui repart garde sa liste jusqu’à la fin de sa sortie', () => {
    const none = meeshyEdgeRailsPresenceOf<string>(null);
    const entering = meeshyEdgeRailsWants(none, 'liste');
    expect(entering).toEqual({ phase: 'entering', content: 'liste' });
    const present = meeshyEdgeRailsSettled(entering);
    expect(present.phase).toBe('present');
    const leaving = meeshyEdgeRailsWants(present, null);
    expect(leaving).toEqual({ phase: 'leaving', content: 'liste' });
    expect(meeshyEdgeRailsIsMounted(leaving) && meeshyEdgeRailsIsAway(leaving)).toBe(true);
    expect(meeshyEdgeRailsWants(leaving, 'autre')).toEqual({ phase: 'present', content: 'autre' });
    expect(meeshyEdgeRailsExited(leaving)).toEqual({ phase: 'absent', content: null });
    expect(meeshyEdgeRailsExited(present)).toBe(present);
  });

  test('une demande par valeur égale ne change rien : le même état, aucun rendu de plus', () => {
    const present = meeshyEdgeRailsPresenceOf({ a: 1 });
    expect(meeshyEdgeRailsWants(present, { a: 1 }, (x, y) => x.a === y.a)).toBe(present);
  });
});

describe('l’activation : un impact, puis l’action', () => {
  test('désactivé : rien ; activé : l’impact avant l’action', () => {
    const calls: string[] = [];
    const run = (isEnabled: boolean): boolean => performMeeshyEdgeRailsTrigger({ isEnabled, haptic: 'medium', play: (haptic) => calls.push(haptic), action: () => calls.push('action') });
    expect(run(false)).toBe(false);
    expect(calls).toEqual([]);
    expect(run(true)).toBe(true);
    expect(calls).toEqual(['medium', 'action']);
  });

  test('↑ ↓ vont au voisin en boucle, Début et Fin aux bouts', () => {
    expect(meeshyEdgeRailStep({ key: 'ArrowDown', index: 2, count: 3 })).toBe(0);
    expect(meeshyEdgeRailStep({ key: 'ArrowUp', index: 0, count: 3 })).toBe(2);
    expect(meeshyEdgeRailStep({ key: 'Home', index: 1, count: 3 })).toBe(0);
    expect(meeshyEdgeRailStep({ key: 'End', index: 1, count: 3 })).toBe(2);
    expect(meeshyEdgeRailStep({ key: 'ArrowDown', index: -1, count: 3 })).toBe(0);
    expect(meeshyEdgeRailStep({ key: 'ArrowUp', index: -1, count: 3 })).toBe(2);
    expect(meeshyEdgeRailStep({ key: 'ArrowLeft', index: 0, count: 3 })).toBeNull();
    expect(meeshyEdgeRailStep({ key: 'Home', index: 0, count: 0 })).toBeNull();
  });
});

describe('deux rails courts : ce qu’on voit', () => {
  test('chaque rail est une barre d’outils verticale, nommée, aux boutons de 44', () => {
    const container = mount(<MeeshyEdgeRails leading={specOf()} trailing={specOf({ name: 'La scène et la publication' })} onAction={noop} />);
    const bars = toolbars(container);
    expect(bars.map((bar) => bar.getAttribute('aria-label'))).toEqual(['Ce qu’on pose', 'La scène et la publication']);
    expect(bars.every((bar) => bar.getAttribute('aria-orientation') === 'vertical')).toBe(true);
    expect(bars[0]?.getAttribute('data-glass-tone')).toBe('deep');
    expect(bars[0]?.className).toContain('kit-rail--compact');
    const [leading, trailing] = [...container.querySelectorAll('.kit-rail-layer')];
    expect([leading?.getAttribute('data-side'), trailing?.getAttribute('data-side')]).toEqual(['leading', 'trailing']);
    expect(buttons(container)).toHaveLength(6);
    expect(buttons(container).every((button) => button.className.includes('kit-btn'))).toBe(true);
    expect(container.querySelector('.kit-rail__header')).toBeNull();
  });

  test('un seul verre par rail : les disques dedans n’en dessinent pas', () => {
    const container = mount(<MeeshyEdgeRails leading={specOf()} onAction={noop} />);
    expect(container.querySelectorAll('.glass-tone:not([data-glass-nested])')).toHaveLength(1);
    expect(container.querySelectorAll('[data-glass-nested]').length).toBeGreaterThan(0);
  });

  test('pas de rail sans bouton, pas de filet en tête, en queue ni doublé', () => {
    expect(toolbars(mount(<MeeshyEdgeRails leading={specOf({ entries: [] })} trailing={null} onAction={noop} />))).toHaveLength(0);
    const container = mount(
      <MeeshyEdgeRails leading={specOf({ entries: [MEESHY_EDGE_RAIL_DIVIDER, ...itemsOf('a'), MEESHY_EDGE_RAIL_DIVIDER, MEESHY_EDGE_RAIL_DIVIDER, ...itemsOf('b'), MEESHY_EDGE_RAIL_DIVIDER] })} onAction={noop} />,
    );
    expect(container.querySelectorAll('.kit-rail__hairline')).toHaveLength(1);
    expect(buttons(container)).toHaveLength(2);
  });

  test('un rail court n’a ni en-tête ni pied, même quand la liste en donne', () => {
    const container = mount(<MeeshyEdgeRails leading={specOf({ header: 'Ajouter', foot: [item('undo')] })} onAction={noop} />);
    expect(container.querySelector('.kit-rail__header')).toBeNull();
    expect(container.querySelector('.kit-rail__foot')).toBeNull();
    expect(buttons(container)).toHaveLength(3);
  });

  test('le nom, la valeur et l’état d’un bouton viennent de la rangée', () => {
    const container = mount(
      <MeeshyEdgeRails
        leading={specOf({ entries: [meeshyEdgeRailEntryItem(item('sound', { label: 'Ajouter un son', value: '2', hint: 'Ouvre la bibliothèque', isOn: true })), ...itemsOf('b')] })}
        onAction={noop}
      />,
    );
    const first = buttons(container)[0];
    expect(first?.getAttribute('aria-label')).toBe('Ajouter un son');
    expect(first?.getAttribute('aria-pressed')).toBe('true');
    expect(first?.getAttribute('aria-description')).toBe('2. Ouvre la bibliothèque');
    expect(first?.getAttribute('data-kit-btn-kind')).toBe('active');
    expect(buttons(container)[1]?.hasAttribute('aria-pressed')).toBe(false);
  });

  test('une rangée destructive est rouge, un bouton désactivé ne sert rien, la pastille n’existe qu’avec sa valeur', () => {
    const played = recordHaptics();
    const calls: string[] = [];
    const container = mount(
      <MeeshyEdgeRails
        leading={specOf({
          entries: [
            meeshyEdgeRailEntryItem(item('trash', { role: 'destructive' })),
            meeshyEdgeRailEntryItem(item('off', { isEnabled: false })),
            meeshyEdgeRailEntryItem(item('dot', { showsCarriedDot: true })),
            meeshyEdgeRailEntryItem(item('dotted', { showsCarriedDot: true, value: '3' })),
          ],
        })}
        onAction={(id) => calls.push(id)}
      />,
    );
    const [trash, off] = buttons(container);
    expect(trash?.getAttribute('data-kit-btn-kind')).toBe('destructive');
    expect(off?.disabled).toBe(true);
    expect(container.querySelectorAll('.kit-rail__dot')).toHaveLength(1);
    act(() => off?.click());
    expect(calls).toEqual([]);
    expect(played).toEqual([]);
  });

  test('la pastille « porte déjà » a la taille et le retrait de la recette, au coin du disque', () => {
    const container = mount(<MeeshyEdgeRails leading={specOf({ entries: [meeshyEdgeRailEntryItem(item('dotted', { showsCarriedDot: true, value: '3' }))] })} onAction={noop} />);
    const dot = container.querySelector<HTMLElement>('.kit-btn__badge > .kit-rail__dot');
    expect(dot?.style.getPropertyValue('--kit-rail-dot')).toBe(`${MEESHY_EDGE_RAILS_RECIPE.carriedDotSide}px`);
    expect(dot?.style.getPropertyValue('--kit-rail-dot-inset')).toBe(`${MEESHY_EDGE_RAILS_RECIPE.carriedDotInset}px`);
  });

  test('un rail trop haut défile : ses bords cachés s’effacent, le fondu suit le défilement, rien quand tout tient', () => {
    const container = mount(<MeeshyEdgeRails leading={specOf({ entries: itemsOf('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h') })} onAction={noop} />);
    const scroll = container.querySelector<HTMLElement>('.kit-rail__scroll') as HTMLElement;
    const metrics = { scrollHeight: 400, clientHeight: 200, scrollTop: 0 };
    for (const key of Object.keys(metrics) as (keyof typeof metrics)[]) {
      Object.defineProperty(scroll, key, { configurable: true, get: () => metrics[key] });
    }
    const fades = (): readonly string[] => [scroll.style.getPropertyValue('--kit-rail-fade-start'), scroll.style.getPropertyValue('--kit-rail-fade-end')];
    const fade = `${MEESHY_EDGE_RAILS_RECIPE.edgeFade}px`;
    act(() => scroll.dispatchEvent(new Event('scroll')));
    expect(scroll.hasAttribute('data-scrolls')).toBe(true);
    expect(fades()).toEqual(['0px', fade]);
    metrics.scrollTop = 100;
    act(() => scroll.dispatchEvent(new Event('scroll')));
    expect(fades()).toEqual([fade, fade]);
    metrics.scrollTop = 200;
    act(() => scroll.dispatchEvent(new Event('scroll')));
    expect(fades()).toEqual([fade, '0px']);
    metrics.scrollHeight = 200;
    metrics.scrollTop = 0;
    act(() => scroll.dispatchEvent(new Event('scroll')));
    expect(scroll.hasAttribute('data-scrolls')).toBe(false);
    expect(fades()).toEqual(['0px', '0px']);
  });

  test('défiler sans franchir un bord n’écrit rien sur l’élément', () => {
    const container = mount(<MeeshyEdgeRails leading={specOf({ entries: itemsOf('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h') })} onAction={noop} />);
    const scroll = container.querySelector<HTMLElement>('.kit-rail__scroll') as HTMLElement;
    const metrics = { scrollHeight: 400, clientHeight: 200, scrollTop: 50 };
    for (const key of Object.keys(metrics) as (keyof typeof metrics)[]) {
      Object.defineProperty(scroll, key, { configurable: true, get: () => metrics[key] });
    }
    act(() => scroll.dispatchEvent(new Event('scroll')));
    const writes: string[] = [];
    const setProperty = scroll.style.setProperty.bind(scroll.style);
    scroll.style.setProperty = (name: string, value: string | null, priority?: string) => {
      writes.push(name);
      setProperty(name, value, priority);
    };
    metrics.scrollTop = 60;
    act(() => scroll.dispatchEvent(new Event('scroll')));
    metrics.scrollTop = 70;
    act(() => scroll.dispatchEvent(new Event('scroll')));
    expect(writes).toEqual([]);
  });

  test('un bouton estompé reste touchable', () => {
    const calls: string[] = [];
    const container = mount(<MeeshyEdgeRails leading={specOf({ entries: [meeshyEdgeRailEntryItem(item('a', { isDimmed: true })), ...itemsOf('b')] })} onAction={(id) => calls.push(id)} />);
    expect(container.querySelector<HTMLElement>('.kit-rail__cell')?.style.getPropertyValue('--kit-rail-cell-opacity')).toBe(String(MEESHY_EDGE_RAILS_RECIPE.itemDimmedOpacity));
    act(() => buttons(container)[0]?.click());
    expect(calls).toEqual(['a']);
  });
});

describe('le toucher', () => {
  test('onAction(id) part une fois, avec UN impact léger', () => {
    const played = recordHaptics();
    const calls: string[] = [];
    const container = mount(<MeeshyEdgeRails leading={specOf()} onAction={(id) => calls.push(id)} />);
    act(() => buttons(container)[1]?.click());
    expect(calls).toEqual(['b']);
    expect(played).toEqual(['light']);
  });

  test('un hôte qui se re-rend à valeurs égales ne re-rend pas les rails, et le dernier rappel sert', () => {
    let slotRenders = 0;
    const slot = () => {
      slotRenders += 1;
      return null;
    };
    const first: string[] = [];
    const second: string[] = [];
    const build = (calls: string[]) => (
      <MeeshyEdgeRails leading={specOf({ entries: [meeshyEdgeRailEntryCustom('paste'), ...itemsOf('a')] })} custom={slot} onAction={(id) => calls.push(id)} />
    );
    const container = mount(build(first));
    expect(slotRenders).toBe(1);
    render(build(second));
    expect(slotRenders).toBe(1);
    act(() => buttons(container)[0]?.click());
    expect(first).toEqual([]);
    expect(second).toEqual(['a']);
  });

  test('l’emplacement custom reçoit son id et la présentation, dans une cellule de 44', () => {
    const seen: [string, MeeshyEdgeRailsPresentation][] = [];
    const container = mount(
      <MeeshyEdgeRails
        leading={specOf({ entries: [meeshyEdgeRailEntryCustom('paste'), ...itemsOf('a')] })}
        custom={(id, presentation) => {
          seen.push([id, presentation]);
          return <button type="button">Coller</button>;
        }}
        onAction={noop}
      />,
    );
    expect(seen).toEqual([['paste', 'compact']]);
    expect(container.querySelector('.kit-rail__cell button')?.textContent).toBe('Coller');
    expect(container.querySelector<HTMLElement>('.kit-rail--compact')?.style.getPropertyValue('--kit-rail-disc')).toBe('44px');
  });

  test('appui long d’un disque : un impact moyen, onLongPress(id), le toucher qui le suit est avalé', async () => {
    const played = recordHaptics();
    const calls: string[] = [];
    const container = mount(
      <MeeshyEdgeRails
        leading={specOf({ entries: [meeshyEdgeRailEntryItem(item('mic', { longPressLabel: 'Enregistrer' })), ...itemsOf('b')] })}
        onAction={(id) => calls.push(`tap:${id}`)}
        onLongPress={(id) => calls.push(`long:${id}`)}
      />,
    );
    const mic = buttons(container)[0] as HTMLButtonElement;
    expect(mic.getAttribute('data-long-press-action')).toBe('Enregistrer');
    await press(mic, MEESHY_EDGE_RAILS_RECIPE.longPressMs + 80);
    expect(calls).toEqual(['long:mic']);
    expect(played).toEqual(['medium']);
    await press(buttons(container)[1] as HTMLButtonElement);
    expect(calls).toEqual(['long:mic', 'tap:b']);
  });

  test('sans libellé d’appui long, ou sans rappel, aucun appui long', () => {
    const container = mount(<MeeshyEdgeRails leading={specOf({ entries: [meeshyEdgeRailEntryItem(item('mic', { longPressLabel: 'Enregistrer' })), ...itemsOf('b')] })} onAction={noop} />);
    expect(buttons(container)[0]?.hasAttribute('data-long-press-action')).toBe(false);
  });
});

describe('sortir, se ranger', () => {
  const toggled = (visibility: MeeshyEdgeRailsVisibility, spec: MeeshyEdgeRailSpec | null = specOf(), onAction: (id: string) => void = noop) => (
    <MeeshyEdgeRails leading={spec} visibility={visibility} onAction={onAction} />
  );

  test('un rail déjà demandé s’affiche à sa place, sans entrer', () => {
    const container = mount(toggled('shown'));
    expect(motionOf(container)?.hasAttribute('data-away')).toBe(false);
  });

  test('il repart par son bord, reste touchable jusqu’au bout, puis se démonte sans rien laisser', async () => {
    const calls: string[] = [];
    const container = mount(toggled('shown', specOf(), (id) => calls.push(id)));
    render(toggled('hidden', specOf(), (id) => calls.push(id)));
    await settle(20);
    expect(motionOf(container)?.hasAttribute('data-away')).toBe(true);
    act(() => buttons(container)[0]?.click());
    expect(calls).toEqual(['a']);
    expect(dimOf(container)?.getAttribute('aria-hidden')).toBe('true');
    expect(dimOf(container)?.hasAttribute('inert')).toBe(false);
    await settle(MEESHY_EDGE_RAILS_RECIPE.slideMs + 80);
    expect(toolbars(container)).toHaveLength(0);
    expect(container.querySelector('.kit-rail-motion')).toBeNull();
  });

  test('pendant sa sortie, le rail garde sa dernière liste', async () => {
    const container = mount(toggled('shown'));
    render(toggled('shown', null));
    await settle(20);
    expect(buttons(container)).toHaveLength(3);
    expect(motionOf(container)?.hasAttribute('data-away')).toBe(true);
    await settle(MEESHY_EDGE_RAILS_RECIPE.slideMs + 80);
    expect(buttons(container)).toHaveLength(0);
  });

  test('il revient : monté hors de sa place, à sa place une image plus tard', async () => {
    const container = mount(toggled('hidden'));
    expect(toolbars(container)).toHaveLength(0);
    render(toggled('shown'));
    expect(motionOf(container)?.hasAttribute('data-away')).toBe(true);
    await settle(80);
    expect(motionOf(container)?.hasAttribute('data-away')).toBe(false);
  });

  test('un rail qui repart puis revient avant la fin ne se démonte pas', async () => {
    const container = mount(toggled('shown'));
    render(toggled('hidden'));
    await settle(50);
    render(toggled('shown'));
    await settle(MEESHY_EDGE_RAILS_RECIPE.slideMs + 80);
    expect(toolbars(container)).toHaveLength(1);
    expect(motionOf(container)?.hasAttribute('data-away')).toBe(false);
  });

  test('la translation vient de la loi, dans les deux sens de lecture', () => {
    const container = mount(<MeeshyEdgeRails leading={specOf()} trailing={specOf()} onAction={noop} edgeInset={10} safeInset={0} />);
    const [leading, trailing] = [...container.querySelectorAll<HTMLElement>('.kit-rail-motion')];
    const vars = (element: HTMLElement | undefined) => [element?.style.getPropertyValue('--kit-rail-away-ltr'), element?.style.getPropertyValue('--kit-rail-away-rtl')];
    expect(vars(leading)).toEqual(['-64px', '64px']);
    expect(vars(trailing)).toEqual(['64px', '-64px']);
  });

  test('sous « réduire les animations » : le départ dure 150 ms et se joue en fondu par Web Animations', async () => {
    const { animations } = reduceMotion();
    const container = mount(toggled('shown'));
    render(toggled('hidden'));
    await settle(20);
    expect(animations.some((animation) => animation.duration === MEESHY_EDGE_RAILS_RECIPE.reducedFadeMs && animation.keyframes.every((frame) => 'opacity' in frame && !('transform' in frame)))).toBe(true);
    await settle(MEESHY_EDGE_RAILS_RECIPE.reducedFadeMs + 60);
    expect(toolbars(container)).toHaveLength(0);
  });

  test('la feuille ne déplace rien sous « réduire les animations » et ne dessine ni flou ni ombre animés', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*\.kit-rail-motion\[data-away\]\s*\{\s*transform: none;/);
    expect(css).toContain(':dir(rtl)');
    const transitions = [...css.matchAll(/transition:([^;]*);/g)].map((match) => match[1] ?? '');
    for (const value of transitions) expect(value.replace(/var\([^)]*\)|ease(-in-out)?|none|\d+ms|\s/g, '')).toMatch(/^(?:(?:transform|opacity|color),?)*$/);
  });

  test('l’id d’un rail n’est porté que tant qu’il est demandé', async () => {
    const asked = (visibility: MeeshyEdgeRailsVisibility) => <MeeshyEdgeRails leading={specOf()} visibility={visibility} onAction={noop} id="rails-actions" />;
    const container = mount(asked('shown'));
    expect(container.querySelector('#rails-actions')).not.toBeNull();
    render(asked('hidden'));
    await settle(20);
    expect(toolbars(container)).toHaveLength(1);
    expect(container.querySelector('#rails-actions')).toBeNull();
    await settle(MEESHY_EDGE_RAILS_RECIPE.slideMs + 80);
    render(<MeeshyEdgeRails leading={null} onAction={noop} id="rails-actions" />);
    expect(container.querySelector('#rails-actions')).toBeNull();
  });

  test('un rail qui se démonte avec le focus le rend à restoreFocusTo', async () => {
    const target = createRef<HTMLButtonElement>();
    const container = mount(
      <>
        <button type="button" ref={target}>
          Plus
        </button>
        <MeeshyEdgeRail spec={specOf()} side="leading" visibility="shown" onAction={noop} restoreFocusTo={target} />
      </>,
    );
    act(() => buttons(container)[1]?.focus());
    expect(document.activeElement).toBe(buttons(container)[1]);
    render(
      <>
        <button type="button" ref={target}>
          Plus
        </button>
        <MeeshyEdgeRail spec={specOf()} side="leading" visibility="hidden" onAction={noop} restoreFocusTo={target} />
      </>,
    );
    await settle(MEESHY_EDGE_RAILS_RECIPE.slideMs + 80);
    expect(document.activeElement).toBe(target.current);
  });
});

describe('libellés : ils restent, ils se grisent', () => {
  const rails = (presentation: MeeshyEdgeRailsPresentation, visibility: MeeshyEdgeRailsVisibility = 'shown', extra: Partial<MeeshyEdgeRailSpec> = {}, onAction: (id: string) => void = noop) => (
    <MeeshyEdgeRails
      leading={specOf({ header: 'Ajouter', entries: [...itemsOf('Texte', 'Média'), MEESHY_EDGE_RAIL_DIVIDER, ...itemsOf('Son')], ...extra })}
      presentation={presentation}
      visibility={visibility}
      onAction={onAction}
    />
  );

  test('un en-tête qui est un titre, des rangées glyphe + mot, la largeur de la recette', () => {
    const container = mount(rails(labeled('regular')));
    const header = container.querySelector('.kit-rail__header');
    expect(header?.getAttribute('role')).toBe('heading');
    expect(header?.textContent).toBe('Ajouter');
    expect(toolbars(container)[0]?.getAttribute('aria-describedby')).toBe(header?.id);
    expect(toolbars(container)[0]?.getAttribute('aria-label')).toBe('Ce qu’on pose');
    expect(toolbars(container)[0]?.style.getPropertyValue('--kit-rail-width')).toBe('210px');
    expect([...container.querySelectorAll('.kit-rail-face__word')].map((word) => word.textContent)).toEqual(['Texte', 'Média', 'Son']);
    expect(container.querySelectorAll('.kit-rail__hairline')).toHaveLength(1);
    expect(container.querySelectorAll('.kit-rail-face__glyph[aria-hidden="true"]')).toHaveLength(3);
  });

  test('les trois largeurs, les mots à deux lignes en serré, la police de 14 en étroit', () => {
    const widths = (['regular', 'narrow', 'tight'] as const).map((width) => {
      const bar = toolbars(mount(rails(labeled(width))))[0];
      const face = bar?.querySelector<HTMLElement>('.kit-rail-face');
      return [bar?.style.getPropertyValue('--kit-rail-width'), face?.style.getPropertyValue('--kit-rail-word-size'), face?.style.getPropertyValue('--kit-rail-word-lines')];
    });
    expect(widths).toEqual([
      ['210px', '15', '1'],
      ['150px', '14', '1'],
      ['112px', '12', '2'],
    ]);
  });

  test('le nom d’une rangée est la phrase lue, son mot court est affiché', () => {
    const container = mount(rails(labeled('regular')));
    const [text] = buttons(container);
    expect(text?.getAttribute('aria-label')).toBe('Ajouter Texte');
    expect(text?.querySelector('.kit-rail-face__word')?.textContent).toBe('Texte');
    expect(text?.querySelector('.kit-btn')).toBeNull();
  });

  test('une rangée allumée est blanche à encre sombre et dit qu’elle est enfoncée', () => {
    const container = mount(rails(labeled('regular'), 'shown', { entries: [meeshyEdgeRailEntryItem(item('Son', { isOn: true })), ...itemsOf('Texte')] }));
    const [lit, plain] = buttons(container);
    expect(lit?.getAttribute('aria-pressed')).toBe('true');
    expect(lit?.querySelector('.kit-rail-face')?.hasAttribute('data-lit')).toBe(true);
    expect(lit?.querySelector<HTMLElement>('.kit-rail-face')?.style.getPropertyValue('--kit-rail-fill-rest')).toBe(String(MEESHY_EDGE_RAILS_RECIPE.litRestFill));
    expect(plain?.querySelector<HTMLElement>('.kit-rail-face')?.style.getPropertyValue('--kit-rail-fill-rest')).toBe('0');
    expect(plain?.hasAttribute('aria-pressed')).toBe(false);
  });

  test('Retirer est en dernier et en rouge, le pied porte ↶ ↷ sous un filet', () => {
    const container = mount(
      rails(labeled('regular'), 'shown', {
        header: 'Sélection',
        name: 'Sélection',
        entries: [...itemsOf('Dupliquer'), meeshyEdgeRailEntryItem(item('Retirer', { role: 'destructive' }))],
        foot: [item('undo', { label: 'Annuler' }), item('redo', { label: 'Rétablir' })],
      }),
    );
    const rows = container.querySelectorAll('.kit-rail-face');
    expect(rows[rows.length - 1]?.getAttribute('data-role')).toBe('destructive');
    expect(container.querySelector('.kit-rail__foot .kit-rail__hairline')).not.toBeNull();
    expect([...container.querySelectorAll('.kit-rail__foot button')].map((button) => button.getAttribute('aria-label'))).toEqual(['Annuler', 'Rétablir']);
    expect(container.querySelector('.kit-rail__foot [data-kit-btn-kind="soft"]')).not.toBeNull();
    expect(buttons(container).map((button) => button.getAttribute('aria-label'))).toEqual(['Ajouter Dupliquer', 'Ajouter Retirer', 'Annuler', 'Rétablir']);
  });

  test('le pied ne défile jamais : il vit hors de ce qui défile', () => {
    const container = mount(rails(labeled('regular'), 'shown', { foot: [item('undo', { label: 'Annuler' })] }));
    expect(container.querySelector('.kit-rail__scroll .kit-rail__foot')).toBeNull();
    expect(container.querySelector('.kit-rail--labeled > .kit-rail__foot')).not.toBeNull();
  });

  test('un pied sans bouton n’est pas dessiné', () => {
    expect(mount(rails(labeled('regular'), 'shown', { foot: [] })).querySelector('.kit-rail__foot')).toBeNull();
  });

  test('onAction(id) une fois, un impact léger ; un appui long moyen, et le toucher suivant est avalé', async () => {
    const played = recordHaptics();
    const calls: string[] = [];
    const container = mount(
      <MeeshyEdgeRails
        leading={specOf({ header: 'Ajouter', entries: [meeshyEdgeRailEntryItem(item('Son', { longPressLabel: 'Enregistrer' })), ...itemsOf('Texte')] })}
        presentation={labeled('regular')}
        onAction={(id) => calls.push(`tap:${id}`)}
        onLongPress={(id) => calls.push(`long:${id}`)}
      />,
    );
    await press(buttons(container)[1] as HTMLButtonElement);
    expect(calls).toEqual(['tap:Texte']);
    expect(played).toEqual(['light']);
    await press(buttons(container)[0] as HTMLButtonElement, MEESHY_EDGE_RAILS_RECIPE.longPressMs + 80);
    expect(calls).toEqual(['tap:Texte', 'long:Son']);
    expect(played).toEqual(['light', 'medium']);
    await press(buttons(container)[0] as HTMLButtonElement);
    expect(calls).toEqual(['tap:Texte', 'long:Son', 'tap:Son']);
  });

  test('désactivée : 40 %, aucun toucher, aucun impact', () => {
    const played = recordHaptics();
    const calls: string[] = [];
    const container = mount(rails(labeled('regular'), 'shown', { entries: [meeshyEdgeRailEntryItem(item('Son', { isEnabled: false })), ...itemsOf('Texte')] }, (id) => calls.push(id)));
    const [off] = buttons(container);
    expect(off?.disabled).toBe(true);
    expect(off?.querySelector<HTMLElement>('.kit-rail-face')?.style.getPropertyValue('--kit-rail-face-opacity')).toBe('0.4');
    act(() => off?.click());
    expect(calls).toEqual([]);
    expect(played).toEqual([]);
  });

  test('grisés : 0,42, ni toucher, ni focus, ni lecteur d’écran — à leur place', () => {
    const container = mount(rails(labeled('narrow'), 'dimmed'));
    const dim = dimOf(container);
    expect(motionOf(container)?.style.getPropertyValue('--kit-rail-dim-opacity')).toBe('0.42');
    expect(dim?.hasAttribute('inert')).toBe(true);
    expect(dim?.getAttribute('aria-hidden')).toBe('true');
    expect(motionOf(container)?.hasAttribute('data-away')).toBe(false);
    expect(dimOf(mount(rails(labeled('narrow'), 'shown')))?.hasAttribute('inert')).toBe(false);
  });

  test('l’emplacement de l’hôte se tait avec son rail : grisé ou rangé, il ne sert ni toucher ni lecture', () => {
    const states: readonly [MeeshyEdgeRailsPresentation, MeeshyEdgeRailsVisibility][] = [
      ['compact', 'dimmed'],
      [labeled('regular'), 'dimmed'],
      [labeled('regular'), 'hidden'],
    ];
    const silenced = states.map(([presentation, visibility]) => {
      const container = mount(
        <MeeshyEdgeRails
          leading={specOf({ entries: [meeshyEdgeRailEntryCustom('paste'), ...itemsOf('a')] })}
          presentation={presentation}
          visibility={visibility}
          custom={(id) => <button type="button">{id}</button>}
          onAction={noop}
        />,
      );
      const slot = [...container.querySelectorAll('button')].find((button) => button.textContent === 'paste');
      return slot?.closest('[inert][aria-hidden="true"]') !== null && slot !== undefined;
    });
    expect(silenced).toEqual([true, true, true]);
  });

  test('hidden en libellé : la place reste, rien n’est lu ni touché', () => {
    const container = mount(rails(labeled('regular'), 'hidden'));
    expect(toolbars(container)).toHaveLength(1);
    expect(motionOf(container)?.style.getPropertyValue('--kit-rail-dim-opacity')).toBe('0');
    expect(dimOf(container)?.hasAttribute('inert')).toBe(true);
    expect(motionOf(container)?.hasAttribute('data-away')).toBe(false);
  });

  test('passer de court à libellé ne rejoue aucune sortie : le rail libellé n’est jamais en translation', async () => {
    const container = mount(rails('compact'));
    render(rails(labeled('regular')));
    await settle(40);
    expect(motionOf(container)?.hasAttribute('data-away')).toBe(false);
    expect(container.querySelector('.kit-rail--labeled')).not.toBeNull();
  });

  test('un rail libellé grisé sous « réduire les animations » se joue en fondu de 150 ms', async () => {
    const { animations } = reduceMotion();
    mount(rails(labeled('regular'), 'shown'));
    render(rails(labeled('regular'), 'dimmed'));
    await settle(20);
    expect(animations.some((animation) => animation.duration === MEESHY_EDGE_RAILS_RECIPE.reducedFadeMs)).toBe(true);
  });
});

describe('au clavier', () => {
  const key = (target: Element, name: string): void => {
    act(() => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    });
  };

  test('chaque bouton est un arrêt de tabulation ; ↑ ↓ bouclent, Début et Fin vont aux bouts', () => {
    const container = mount(<MeeshyEdgeRails leading={specOf()} onAction={noop} />);
    const stops = buttons(container);
    expect(stops.every((button) => button.tabIndex >= 0)).toBe(true);
    act(() => stops[0]?.focus());
    key(stops[0] as Element, 'ArrowDown');
    expect(document.activeElement).toBe(stops[1]);
    key(stops[1] as Element, 'End');
    expect(document.activeElement).toBe(stops[2]);
    key(stops[2] as Element, 'ArrowDown');
    expect(document.activeElement).toBe(stops[0]);
    key(stops[0] as Element, 'ArrowUp');
    expect(document.activeElement).toBe(stops[2]);
    key(stops[2] as Element, 'Home');
    expect(document.activeElement).toBe(stops[0]);
  });

  test('les rangées libellées suivent les mêmes flèches, et sautent une rangée désactivée', () => {
    const container = mount(
      <MeeshyEdgeRails
        leading={specOf({ entries: [...itemsOf('a'), meeshyEdgeRailEntryItem(item('off', { isEnabled: false })), ...itemsOf('c')] })}
        presentation={labeled('regular')}
        onAction={noop}
      />,
    );
    const stops = buttons(container).filter((button) => !button.disabled);
    act(() => stops[0]?.focus());
    key(stops[0] as Element, 'ArrowDown');
    expect(document.activeElement).toBe(stops[1]);
  });
});

describe('le dessin d’une rangée, seul', () => {
  test('c’est un atome opaque : ni bouton, ni nom accessible ; il se presse et se dit allumé', () => {
    const container = mount(
      <button type="button" aria-label="Plus">
        <MeeshyEdgeRailRowFace item={item('more', { label: 'Plus d’options', title: 'Plus', isOn: true })} width="narrow" pressed />
      </button>,
    );
    const face = container.querySelector('.kit-rail-face');
    expect(face?.tagName).toBe('SPAN');
    expect(face?.getAttribute('data-width')).toBe('narrow');
    expect(face?.hasAttribute('data-lit')).toBe(true);
    expect(face?.hasAttribute('data-pressed')).toBe(true);
    expect(face?.querySelector('.kit-rail-face__word')?.textContent).toBe('Plus');
    expect(face?.hasAttribute('aria-label')).toBe(false);
    expect(container.querySelectorAll('button')).toHaveLength(1);
  });
});

describe('un rail seul, posé par l’hôte', () => {
  test('le viseur n’en garde qu’un : un filet entre deux groupes, aucun autre rail', () => {
    const container = mount(
      <MeeshyEdgeRail
        spec={{ name: 'Le viseur', entries: [...itemsOf('flip', 'flash'), MEESHY_EDGE_RAIL_DIVIDER, ...itemsOf('timer', 'grid')] }}
        side="trailing"
        onAction={noop}
      />,
    );
    expect(toolbars(container)).toHaveLength(1);
    expect(container.querySelector('.kit-rail-layer')?.getAttribute('data-side')).toBe('trailing');
    expect(container.querySelectorAll('.kit-rail__hairline')).toHaveLength(1);
  });

  test('la place laissée libre par l’hôte est lue en nombres', () => {
    const container = mount(
      <MeeshyEdgeRail spec={specOf()} side="leading" onAction={noop} edgeInset={10} safeInset={47} clearance={{ top: 60, bottom: 90, inline: 120 }} />,
    );
    const place = container.querySelector<HTMLElement>('.kit-rail-place');
    expect(place?.style.getPropertyValue('--kit-rail-pad-inline')).toBe('177px');
    expect(place?.style.getPropertyValue('--kit-rail-clear-top')).toBe('60px');
    expect(place?.style.getPropertyValue('--kit-rail-clear-bottom')).toBe('90px');
    expect(motionOf(container)?.style.getPropertyValue('--kit-rail-away-ltr')).toBe('-111px');
  });
});

describe('le contraste, calculé depuis la recette et les jetons', () => {
  const dark = loadIosSchemes().dark;
  const aliases = loadColorAliasMap();
  const colorOf = (token: string): RGBA => resolveColor(`var(${aliases[token] ?? token})`, dark);
  const over = (top: RGBA, below: RGBA): RGBA => {
    const alpha = top.a + below.a * (1 - top.a);
    const mix = (a: number, b: number): number => Math.round((a * top.a + b * below.a * (1 - top.a)) / alpha);
    return { r: mix(top.r, below.r), g: mix(top.g, below.g), b: mix(top.b, below.b), a: alpha };
  };
  const white = colorOf('--ios-on-media');
  const deep = loadKitGlassTones().deep.regular;
  const plateau = colorOf('--ios-surface');
  const glass = over({ ...colorOf('--ios-media-backdrop'), a: deep.alpha / 100 }, plateau);

  test('le mot et l’en-tête à 75 % tiennent 4,5:1 sur le verre posé sur le plateau sombre', () => {
    expect(wcagContrastRatio(white, glass)).toBeGreaterThanOrEqual(4.5);
    const header = over({ ...white, a: MEESHY_EDGE_RAILS_RECIPE.headerOpacity }, glass);
    expect(wcagContrastRatio(header, glass)).toBeGreaterThanOrEqual(4.5);
  });

  test('Retirer, en rouge doux, tient 4,5:1 sur le verre posé sur le plateau sombre', () => {
    expect(wcagContrastRatio(colorOf('--ios-error'), glass)).toBeGreaterThanOrEqual(4.5);
  });

  test('la rangée allumée : l’encre sombre sur le blanc tient 4,5:1', () => {
    const fill = over({ ...white, a: MEESHY_EDGE_RAILS_RECIPE.litRestFill }, glass);
    expect(wcagContrastRatio(colorOf('--ios-indigo-950'), fill)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('la source de K12', () => {
  const files = ['meeshy-edge-rails.tsx', 'meeshy-edge-rails-recipe.ts', 'meeshy-edge-rails-model.ts', 'meeshy-edge-rails-hooks.ts'].map((name) => ({ name, text: readFileSync(join(KIT, name), 'utf8') }));
  const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\w])\/\/.*$/gm, '$1');

  test('aucun verre dessiné : le verre est celui de K01, le disque celui de K02', () => {
    for (const { name, text } of files) {
      expect([name, /backdrop-filter|glassEffect|adaptiveGlass|className="[^"]*\bglass/.test(code(text))]).toEqual([name, false]);
    }
    expect(css).not.toMatch(/backdrop-filter|box-shadow:[^;]*blur/);
  });

  test('aucune chaîne traduite : l’hôte donne tous les mots', () => {
    for (const { name, text } of files) expect([name, /[À-ÿ]/.test(code(text))]).toEqual([name, false]);
  });

  test('aucune couleur ni rayon écrits : des jetons, ou la recette', () => {
    for (const { name, text } of files) expect([name, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(code(text))]).toEqual([name, false]);
    const sheet = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(sheet.match(/#[0-9a-fA-F]{3,8}\b/g)).toEqual(['#000', '#000']);
    expect(sheet).not.toMatch(/border-radius:\s*\d/);
  });

  test('un composant du kit n’ajoute aucune dépendance', () => {
    for (const { name, text } of files) {
      const modules = [...text.matchAll(/from '([^']+)'/g)].map((match) => match[1] ?? '');
      expect([name, modules.filter((module) => !module.startsWith('.') && !module.startsWith('@/') && module !== 'react')]).toEqual([name, []]);
    }
  });
});
