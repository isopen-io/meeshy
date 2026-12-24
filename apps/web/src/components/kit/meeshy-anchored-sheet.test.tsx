import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { useRef, type ReactElement } from 'react';

import { kitMount } from '@/test-support/kit-mount';

import { contrastRatio } from './kit-color';
import { MEESHY_ANCHORED_SHEET, MEESHY_SHEET_FOOTPRINT_VAR, MeeshyAnchoredSheet, meeshySheetHandleOpacity } from './meeshy-anchored-sheet';

const { mount, render, act } = kitMount();

const source = (path: string): string => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

const dialogOf = (container: HTMLElement): HTMLDialogElement => {
  const dialog = container.querySelector<HTMLDialogElement>('dialog');
  if (dialog === null) throw new Error('la feuille n’est pas rendue');
  return dialog;
};

const sized = (dialog: HTMLElement, height: number): void => {
  Object.defineProperty(dialog, 'offsetHeight', { value: height, configurable: true });
};

const point = (target: Element, type: string, clientY: number, at: number): void => {
  const event = new window.MouseEvent(type, { bubbles: true, clientY, button: 0 });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true }, timeStamp: { value: 1000 + at } });
  act(() => {
    target.dispatchEvent(event);
  });
};

const drag = (container: HTMLElement, steps: readonly (readonly [number, number])[]): void => {
  const grip = container.querySelector('[data-kit-sheet-grip]');
  if (grip === null) throw new Error('la feuille n’a pas de prise');
  const [first, ...rest] = steps;
  const last = rest[rest.length - 1];
  if (first === undefined || last === undefined) throw new Error('un glissé a au moins deux points');
  point(grip, 'pointerdown', ...first);
  for (const step of rest) point(grip, 'pointermove', ...step);
  point(grip, 'pointerup', ...last);
};

const originalShow = globalThis.HTMLDialogElement?.prototype.show;
afterEach(() => {
  if (originalShow !== undefined) HTMLDialogElement.prototype.show = originalShow;
});

describe('MeeshyAnchoredSheet — la fenêtre', () => {
  test('fermée : rien n’est rendu', () => {
    expect(mount(<MeeshyAnchoredSheet title="Traduire" open={false} onDismiss={() => {}} />).innerHTML).toBe('');
  });

  test('ouverte : une fenêtre nommée par son titre', () => {
    const dialog = dialogOf(mount(<MeeshyAnchoredSheet title="Traduire" closeLabel="Fermer" onDismiss={() => {}} />));
    expect(dialog.open).toBe(true);
    const heading = dialog.querySelector('h2');
    expect(heading?.textContent).toBe('Traduire');
    expect(dialog.getAttribute('aria-labelledby')).toBe(heading?.id ?? '');
  });

  test('sans titre : le nom d’accessibilité, ni en-tête ni ✕', () => {
    const dialog = dialogOf(mount(<MeeshyAnchoredSheet accessibilityLabel="Options" closeLabel="Fermer" onDismiss={() => {}} />));
    expect(dialog.getAttribute('aria-label')).toBe('Options');
    expect(dialog.querySelector('[data-kit-sheet-header], [data-kit-sheet-close]')).toBeNull();
  });

  test('par-dessus un contenu vivant : ouverte sans modalité, sans voile', () => {
    let shown = 0;
    mount(<div />);
    HTMLDialogElement.prototype.show = function show(this: HTMLDialogElement) {
      shown += 1;
      this.setAttribute('open', '');
    };
    const dialog = dialogOf(mount(<MeeshyAnchoredSheet title="Stickers" outside="passesThrough" scrim onDismiss={() => {}} />));
    expect(shown).toBe(1);
    expect(dialog.hasAttribute('data-scrim')).toBe(false);
  });
});

describe('MeeshyAnchoredSheet — l’en-tête', () => {
  test('la fin d’en-tête prend la place du ✕', () => {
    const container = mount(<MeeshyAnchoredSheet title="Son" closeLabel="Fermer" trailing={<button type="button">OK</button>} onDismiss={() => {}} />);
    expect(container.querySelector('[data-kit-sheet-close]')).toBeNull();
    expect(container.querySelector('[data-kit-sheet-header]')?.textContent).toContain('OK');
  });

  test('sans glissé : pas de poignée', () => {
    const container = mount(<MeeshyAnchoredSheet title="Son" isDragDismissEnabled={false} onDismiss={() => {}} />);
    expect(container.querySelector('[data-kit-sheet-handle]')).toBeNull();
    expect(container.querySelector('[data-draggable]')).toBeNull();
  });

  test('sans cran, la poignée se tait', () => {
    expect(mount(<MeeshyAnchoredSheet title="Son" onDismiss={() => {}} />).querySelector('[data-kit-sheet-handle]')?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('MeeshyAnchoredSheet — la fermeture', () => {
  const closes = (): { readonly element: ReactElement; readonly count: () => number } => {
    let count = 0;
    return { element: <MeeshyAnchoredSheet title="Traduire" closeLabel="Fermer" onDismiss={() => (count += 1)}><p>corps</p></MeeshyAnchoredSheet>, count: () => count };
  };

  test('le ✕ ferme une fois', () => {
    const { element, count } = closes();
    const container = mount(element);
    act(() => container.querySelector<HTMLButtonElement>('[data-kit-sheet-close]')?.click());
    expect(count()).toBe(1);
  });

  test('un toucher hors de la feuille ferme ; un appui commencé dedans, non', () => {
    const { element, count } = closes();
    const dialog = dialogOf(mount(element));
    const body = dialog.querySelector('[data-kit-sheet-body]') as Element;
    point(body, 'pointerdown', 10, 0);
    point(dialog, 'click', 10, 10);
    expect(count()).toBe(0);
    point(dialog, 'pointerdown', 10, 20);
    point(dialog, 'click', 10, 30);
    expect(count()).toBe(1);
  });

  test('un glissé court revient, sans rien laisser ; un long ferme une fois', () => {
    const { element, count } = closes();
    const container = mount(element);
    const dialog = dialogOf(container);
    sized(dialog, 400);
    drag(container, [[100, 0], [130, 200], [130, 400]]);
    expect(count()).toBe(0);
    expect(dialog.style.getPropertyValue('translate')).toBe('');
    expect(dialog.hasAttribute('data-dragging')).toBe(false);
    drag(container, [[100, 500], [260, 900], [260, 1200]]);
    expect(count()).toBe(1);
  });

  test('un jet ferme avant le quart de la hauteur', () => {
    const { element, count } = closes();
    const container = mount(element);
    sized(dialogOf(container), 400);
    drag(container, [[100, 0], [140, 40]]);
    expect(count()).toBe(1);
  });

  test('vers le haut, la feuille ne se soulève pas', () => {
    const { element } = closes();
    const container = mount(element);
    const dialog = dialogOf(container);
    sized(dialog, 400);
    const grip = container.querySelector('[data-kit-sheet-grip]') as Element;
    point(grip, 'pointerdown', 100, 0);
    point(grip, 'pointermove', 40, 100);
    expect(dialog.style.getPropertyValue('translate')).toBe('0 0px');
  });

  test('fermée par l’hôte : onDismiss n’est pas rappelé, le focus revient où l’hôte le dit', async () => {
    let count = 0;
    const target = document.createElement('button');
    document.body.appendChild(target);
    mount(<MeeshyAnchoredSheet title="Traduire" onDismiss={() => (count += 1)} restoreFocusTo={target} />);
    render(<MeeshyAnchoredSheet title="Traduire" open={false} onDismiss={() => (count += 1)} />);
    await Promise.resolve();
    expect(count).toBe(0);
    expect(document.activeElement).toBe(target);
    target.remove();
  });
});

describe('MeeshyAnchoredSheet — les crans', () => {
  const HEIGHT = { detents: [0.62, 0.3], initial: 1, handleLabel: 'Hauteur de la feuille' };

  test('la poignée est un bouton nommé, réduit puis agrandi', () => {
    const container = mount(<MeeshyAnchoredSheet title="Langues" height={HEIGHT} onDismiss={() => {}} />);
    const handle = () => container.querySelector<HTMLButtonElement>('button[data-kit-sheet-handle]');
    expect(handle()?.getAttribute('aria-label')).toBe('Hauteur de la feuille');
    expect(handle()?.getAttribute('aria-expanded')).toBe('false');
    act(() => handle()?.click());
    expect(handle()?.getAttribute('aria-expanded')).toBe('true');
    act(() => handle()?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    expect(handle()?.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('MeeshyAnchoredSheet — la place publiée', () => {
  function Host({ open, onPlace }: { readonly open: boolean; readonly onPlace: (px: number) => void }) {
    const host = useRef<HTMLDivElement>(null);
    return (
      <div ref={host} data-host="">
        <MeeshyAnchoredSheet title="Langues" open={open} height={{ detents: [0.3, 0.5], handleLabel: 'Hauteur' }} footprintHost={host} onFootprintChange={onPlace} onDismiss={() => {}} />
      </div>
    );
  }

  test('le cran au repos à l’ouverture, une fois ; inchangée sous le doigt ; nulle à la fermeture', () => {
    const places: number[] = [];
    const onPlace = (px: number) => places.push(px);
    const container = mount(<Host open={false} onPlace={onPlace} />);
    expect(places).toEqual([]);
    render(<Host open onPlace={onPlace} />);
    const host = container.querySelector<HTMLElement>('[data-host]');
    const rest = Math.round(Math.min(window.innerHeight * 0.3, window.innerHeight - MEESHY_ANCHORED_SHEET.reservedAbove));
    expect(places).toEqual([rest]);
    expect(host?.style.getPropertyValue(MEESHY_SHEET_FOOTPRINT_VAR)).toBe(`${rest}px`);
    const grip = container.querySelector('[data-kit-sheet-grip]') as Element;
    point(grip, 'pointerdown', 100, 0);
    point(grip, 'pointermove', 120, 100);
    expect(places).toHaveLength(1);
    render(<Host open={false} onPlace={onPlace} />);
    expect(places).toEqual([rest, 0]);
    expect(host?.style.getPropertyValue(MEESHY_SHEET_FOOTPRINT_VAR)).toBe('');
  });
});

describe('MeeshyAnchoredSheet — la matière', () => {
  const blend = (ink: number, ground: number, opacity: number): string => Math.round(ink * opacity + ground * (1 - opacity)).toString(16).padStart(2, '0');

  test('la poignée tient 3:1 sur l’indigo profond, le titre 4,5:1', () => {
    const opacity = meeshySheetHandleOpacity('dark');
    const handle = `#${[0x1e, 0x1b, 0x4b].map((channel) => blend(255, channel, opacity)).join('')}`;
    expect(contrastRatio(handle, '#1e1b4b')).toBeGreaterThanOrEqual(3);
    expect(contrastRatio('#ffffff', '#1e1b4b')).toBeGreaterThanOrEqual(4.5);
  });

  test('opaque : aucun flou, aucune couleur écrite en dur', () => {
    const css = source('../../styles/kit-anchored-sheet.css');
    expect(css).not.toMatch(/backdrop-filter|filter:/);
    expect(css + source('./meeshy-anchored-sheet.tsx')).not.toMatch(/#(?:[0-9a-f]{3}|[0-9a-f]{6})\b|rgba?\(/i);
  });

  test('le mouvement ne joue que si l’appareil le permet', () => {
    const [still = ''] = source('../../styles/kit-anchored-sheet.css').split('@media (prefers-reduced-motion: no-preference)');
    expect(still).not.toMatch(/animation|transition/);
  });
});
