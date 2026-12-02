import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactNode } from 'react';

import { kitMount } from '@/test-support/kit-mount';

import { MeeshyGlassButton } from './meeshy-glass-button';
import {
  MeeshyGlassPill,
  MeeshyGlassPillDock,
  meeshyGlassPillPlace,
  meeshyGlassPillRecipe,
  type MeeshyGlassPillPresence,
  type MeeshyGlassPillSize,
} from './meeshy-glass-pill';
import { MeeshyGlassScope, type MeeshyGlassTone } from './meeshy-glass-tone';
import { contentK10, entryK10 } from './catalog/k10';

const { mount, render, act } = kitMount();

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const APP = fileURLToPath(new URL('../../../', import.meta.url));
const KIT = join(APP, 'src', 'components', 'kit');

const VECTORS = JSON.parse(readFileSync(join(ROOT, 'docs', 'product', 'kit', 'K10-MeeshyGlassPill.vectors.json'), 'utf8')) as {
  readonly recipe: Readonly<Record<string, number>>;
  readonly fit: readonly { readonly hostWidth: number; readonly buttonCount: number; readonly primaryWidth: number | null; readonly size: number; readonly scrolls: boolean }[];
};

const css = readFileSync(join(APP, 'src', 'styles', 'kit-glass-pill.css'), 'utf8');
const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, ' ');

type Stubbed = { readonly name: string; readonly descriptor: PropertyDescriptor | undefined };

const stubbed: Stubbed[] = [];

const stub = (name: 'clientWidth' | 'offsetWidth', get: (element: HTMLElement) => number): void => {
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  if (!stubbed.some((entry) => entry.name === name)) stubbed.push({ name, descriptor: Object.getOwnPropertyDescriptor(proto, name) });
  Object.defineProperty(proto, name, {
    configurable: true,
    get(this: HTMLElement) {
      return get(this);
    },
  });
};

const measureWith = (input: { readonly hostWidth: number; readonly primaryWidth?: number }): void => {
  stub('clientWidth', (element) => (element.hasAttribute('data-kit-pill-host') ? input.hostWidth : 0));
  stub('offsetWidth', (element) => (element.hasAttribute('data-kit-pill-primary') ? (input.primaryWidth ?? 0) : 0));
};

afterEach(() => {
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  for (const { name, descriptor } of stubbed.splice(0)) {
    if (descriptor === undefined) delete proto[name];
    else Object.defineProperty(proto, name, descriptor);
  }
  delete (window as unknown as { matchMedia?: unknown }).matchMedia;
});

const tools = (count: number) => (size: MeeshyGlassPillSize): ReactNode =>
  Array.from({ length: count }, (_, index) => (
    <MeeshyGlassButton key={index} label={`Outil ${index + 1}`} glyph="•" size={size} onPress={() => {}} data={{ 'data-probe-size': String(size) }} />
  ));

const sizesOf = (container: HTMLElement): readonly string[] => [...container.querySelectorAll('[data-probe-size]')].map((button) => button.getAttribute('data-probe-size') ?? '');
const pill = (container: HTMLElement): HTMLElement => {
  const found = container.querySelector<HTMLElement>('[data-kit-pill]');
  if (found === null) throw new Error('pilule absente');
  return found;
};
const toolbar = (container: HTMLElement): HTMLElement => {
  const found = container.querySelector<HTMLElement>('[role="toolbar"]');
  if (found === null) throw new Error('rangée absente');
  return found;
};
const primary = <span data-probe-primary="">Publier</span>;

describe('MeeshyGlassPill — le nom, le rôle, l’ordre de lecture', () => {
  test('sans dessus, la rangée est la barre d’outils nommée', () => {
    const container = mount(<MeeshyGlassPill label="Pilule du composer">{tools(3)}</MeeshyGlassPill>);
    const bar = toolbar(container);
    expect(bar.getAttribute('aria-label')).toBe('Pilule du composer');
    expect(bar.getAttribute('aria-orientation')).toBe('horizontal');
    expect(container.querySelector('[role="group"]')).toBeNull();
  });

  test('avec un dessus, un groupe nommé enveloppe le dessus puis la rangée puis l’action principale', () => {
    const container = mount(
      <MeeshyGlassPill label="Options du texte" above={<p data-probe-above="">Couleur</p>} primary={primary}>
        {tools(2)}
      </MeeshyGlassPill>,
    );
    const group = container.querySelector('[role="group"]');
    expect(group?.getAttribute('aria-label')).toBe('Options du texte');
    const order = [...(group?.querySelectorAll('[data-probe-above], [role="toolbar"], [data-probe-primary]') ?? [])].map((node) => node.getAttribute('role') ?? [...node.getAttributeNames()].find((name) => name.startsWith('data-probe')));
    expect(order).toEqual(['data-probe-above', 'toolbar', 'data-probe-primary']);
  });

  test('l’action principale est toujours en dernier, hors de la barre d’outils', () => {
    const container = mount(<MeeshyGlassPill label="Pilule" primary={primary}>{tools(2)}</MeeshyGlassPill>);
    expect(toolbar(container).querySelector('[data-probe-primary]')).toBeNull();
    const row = container.querySelector('[data-kit-pill-row]');
    expect(row?.lastElementChild?.getAttribute('data-kit-pill-primary')).toBe('');
  });
});

describe('MeeshyGlassPill — un seul verre', () => {
  test('un verre dessiné, pas un par bouton emboîté', () => {
    const container = mount(<MeeshyGlassPill label="Pilule" primary={primary}>{tools(4)}</MeeshyGlassPill>);
    expect(container.querySelectorAll('.glass-tone:not([data-glass-nested])').length).toBe(1);
    const buttons = [...container.querySelectorAll('button')];
    expect(buttons.length).toBe(4);
    expect(buttons.every((button) => !button.classList.contains('glass-tone') || button.hasAttribute('data-glass-nested'))).toBe(true);
    expect(container.querySelectorAll('[data-kit-pill-skin]').length).toBe(1);
  });

  test('le verre demandé est celui de l’hôte, ou celui que la pilule reçoit', () => {
    const inherited = mount(
      <MeeshyGlassScope tone="onLight">
        <MeeshyGlassPill label="Pilule">{tools(2)}</MeeshyGlassPill>
      </MeeshyGlassScope>,
    );
    expect(inherited.querySelector('[data-kit-pill-skin] .glass-tone')?.getAttribute('data-glass-tone')).toBe('onLight');
    const forced = mount(
      <MeeshyGlassScope tone="onLight">
        <MeeshyGlassPill label="Pilule" tone="plain">{tools(2)}</MeeshyGlassPill>
      </MeeshyGlassScope>,
    );
    expect(forced.querySelector('[data-kit-pill-skin] .glass-tone')?.getAttribute('data-glass-tone')).toBe('plain');
  });

  test('le dessus passe le verre en dense et la largeur au plafond de 560', () => {
    const rest = mount(<MeeshyGlassPill label="Pilule">{tools(2)}</MeeshyGlassPill>);
    expect(rest.querySelector('[data-kit-pill-skin] .glass-tone')?.getAttribute('data-glass-density')).toBe('regular');
    expect(pill(rest).hasAttribute('data-above')).toBe(false);
    const grown = mount(
      <MeeshyGlassPill label="Pilule" above={<p>Couleur</p>}>
        {tools(2)}
      </MeeshyGlassPill>,
    );
    expect(grown.querySelector('[data-kit-pill-skin] .glass-tone')?.getAttribute('data-glass-density')).toBe('dense');
    expect(pill(grown).hasAttribute('data-above')).toBe(true);
    expect(pill(grown).style.getPropertyValue('--kit-pill-expanded')).toBe('35rem');
  });

  test('le plafond du dessus et celui de la répartition se règlent, en rem', () => {
    const container = mount(
      <MeeshyGlassPill label="Pilule" layout={{ spread: 320 }} expandedMaxWidth={400} above={<p>Couleur</p>}>
        {tools(2)}
      </MeeshyGlassPill>,
    );
    expect(pill(container).style.getPropertyValue('--kit-pill-spread')).toBe('20rem');
    expect(pill(container).style.getPropertyValue('--kit-pill-expanded')).toBe('25rem');
  });

  test('la disposition serrée est celle par défaut, la répartie plafonne à 440', () => {
    expect(pill(mount(<MeeshyGlassPill label="Pilule">{tools(2)}</MeeshyGlassPill>)).getAttribute('data-layout')).toBe('hug');
    const spread = pill(mount(<MeeshyGlassPill label="Appel" layout={{ spread: meeshyGlassPillRecipe.spreadMaxWidth }}>{tools(2)}</MeeshyGlassPill>));
    expect(spread.getAttribute('data-layout')).toBe('spread');
    expect(spread.style.getPropertyValue('--kit-pill-spread')).toBe('27.5rem');
  });
});

describe('MeeshyGlassPill — loi 13 : jamais une bande vide', () => {
  test('ni bouton, ni action principale, ni dessus : aucun verre', () => {
    const container = mount(<MeeshyGlassPill label="Pilule" />);
    expect(pill(container).hasAttribute('data-empty')).toBe(true);
    expect(container.querySelector('[data-kit-pill-skin]')).toBeNull();
  });

  test('une rangée qui se mesure vide ne demande pas de verre', () => {
    const container = mount(<MeeshyGlassPill label="Pilule">{() => []}</MeeshyGlassPill>);
    expect(pill(container).hasAttribute('data-empty')).toBe(true);
    expect(container.querySelector('[data-kit-pill-skin]')).toBeNull();
  });

  test('l’action principale seule porte un verre, un dessus seul aussi', () => {
    expect(pill(mount(<MeeshyGlassPill label="Pilule" primary={primary} />)).hasAttribute('data-empty')).toBe(false);
    const aboveOnly = mount(<MeeshyGlassPill label="Appel" above={<p>Sous-titres</p>} />);
    expect(pill(aboveOnly).hasAttribute('data-empty')).toBe(false);
    expect(aboveOnly.querySelector('[role="toolbar"]')).toBeNull();
  });

  test('pas de filet sans dessus, un filet avec', () => {
    expect(mount(<MeeshyGlassPill label="Pilule" showsDivider>{tools(2)}</MeeshyGlassPill>).querySelector('[data-kit-pill-divider]')).toBeNull();
    const both = mount(
      <MeeshyGlassPill label="Pilule" showsDivider above={<p>Couleur</p>}>
        {tools(2)}
      </MeeshyGlassPill>,
    );
    expect(both.querySelector('[data-kit-pill-divider]')?.getAttribute('aria-hidden')).toBe('true');
    const none = mount(
      <MeeshyGlassPill label="Pilule" above={<p>Couleur</p>}>
        {tools(2)}
      </MeeshyGlassPill>,
    );
    expect(none.querySelector('[data-kit-pill-divider]')).toBeNull();
  });
});

describe('MeeshyGlassPill — la loi d’ajustement, rendue', () => {
  test('chaque vecteur : la pilule rendue retient la taille et le défilement de la loi', () => {
    for (const vector of VECTORS.fit.filter((entry) => entry.buttonCount > 0)) {
      measureWith({ hostWidth: meeshyGlassPillPlace(vector.hostWidth), primaryWidth: vector.primaryWidth ?? 0 });
      const container = mount(
        <MeeshyGlassPill label="Pilule" primary={vector.primaryWidth === null ? undefined : primary}>
          {tools(vector.buttonCount)}
        </MeeshyGlassPill>,
      );
      expect(new Set(sizesOf(container))).toEqual(new Set([String(vector.size)]));
      expect(sizesOf(container).length).toBe(vector.buttonCount);
      expect(toolbar(container).hasAttribute('data-scrolls')).toBe(vector.scrolls);
    }
  });

  test('une rangée qui défile garde son action principale hors du défilement', () => {
    measureWith({ hostWidth: 296, primaryWidth: 100 });
    const container = mount(<MeeshyGlassPill label="Pilule" primary={primary}>{tools(8)}</MeeshyGlassPill>);
    expect(toolbar(container).hasAttribute('data-scrolls')).toBe(true);
    expect(toolbar(container).querySelector('[data-probe-primary]')).toBeNull();
    expect(container.querySelector('[data-kit-pill-primary]')).not.toBeNull();
  });

  test('la place revenue de l’hôte rend la taille : le rétrécissement se fait sans toucher à la liste', () => {
    measureWith({ hostWidth: 366 });
    const container = mount(<MeeshyGlassPill label="Pilule">{tools(7)}</MeeshyGlassPill>);
    expect(sizesOf(container)[0]).toBe('44');
    measureWith({ hostWidth: 340 });
    render(<MeeshyGlassPill label="Pilule">{tools(7)}</MeeshyGlassPill>);
    expect(sizesOf(container)[0]).toBe('40');
  });

  test('sans mesure (hôte à largeur nulle), la pilule garde ses boutons de 48 sans défiler', () => {
    const container = mount(<MeeshyGlassPill label="Pilule">{tools(7)}</MeeshyGlassPill>);
    expect(sizesOf(container)[0]).toBe('48');
    expect(toolbar(container).hasAttribute('data-scrolls')).toBe(false);
  });
});

describe('MeeshyGlassPill — le retrait', () => {
  const stowed = (presence: MeeshyGlassPillPresence, onRevive?: () => void) => (
    <MeeshyGlassPill label="Pilule" presence={presence} onRevive={onRevive}>
      {tools(3)}
    </MeeshyGlassPill>
  );

  const touch = (element: HTMLElement): void => {
    act(() => {
      element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
  };

  test('rangée, elle est absente du lecteur d’écran et du clavier dès le début du retrait', () => {
    const container = mount(stowed('shown'));
    expect(container.querySelector('[data-kit-pill-content]')?.hasAttribute('inert')).toBe(false);
    render(stowed('stowed'));
    const content = container.querySelector('[data-kit-pill-content]');
    expect(content?.hasAttribute('inert')).toBe(true);
    expect(pill(container).getAttribute('aria-hidden')).toBe('true');
    expect(pill(container).getAttribute('data-presence')).toBe('stowed');
  });

  test('rangée avec un dessus, le groupe nommé quitte lui aussi le lecteur d’écran, et y revient avec elle', () => {
    const carried = (presence: MeeshyGlassPillPresence) => (
      <MeeshyGlassPill label="Options du texte" presence={presence} above={<p>Couleur</p>}>
        {tools(2)}
      </MeeshyGlassPill>
    );
    const container = mount(carried('shown'));
    expect(pill(container).getAttribute('role')).toBe('group');
    expect(pill(container).hasAttribute('aria-hidden')).toBe(false);
    render(carried('stowed'));
    expect(pill(container).getAttribute('aria-hidden')).toBe('true');
    render(carried('shown'));
    expect(pill(container).hasAttribute('aria-hidden')).toBe(false);
  });

  test('un toucher pendant le retrait appelle onRevive une fois, sans prendre le toucher', () => {
    let revived = 0;
    const container = mount(stowed('shown', () => (revived += 1)));
    render(stowed('stowed', () => (revived += 1)));
    const event = new Event('pointerdown', { bubbles: true, cancelable: true });
    act(() => {
      pill(container).dispatchEvent(event);
    });
    expect(revived).toBe(1);
    expect(event.defaultPrevented).toBe(false);
  });

  test('après le terme du fondu, plus rien ne la rappelle', () => {
    let revived = 0;
    const container = mount(stowed('shown', () => (revived += 1)));
    const realNow = performance.now.bind(performance);
    let now = 1_000;
    performance.now = () => now;
    try {
      render(stowed('stowed', () => (revived += 1)));
      now += 249;
      touch(pill(container));
      expect(revived).toBe(1);
      now += 2;
      touch(pill(container));
      expect(revived).toBe(1);
    } finally {
      performance.now = realNow;
    }
  });

  test('sous « réduire les animations », la grâce est de 150 ms', () => {
    (window as unknown as { matchMedia: (query: string) => { matches: boolean } }).matchMedia = () => ({ matches: true });
    let revived = 0;
    const container = mount(stowed('shown', () => (revived += 1)));
    const realNow = performance.now.bind(performance);
    let now = 5_000;
    performance.now = () => now;
    try {
      render(stowed('stowed', () => (revived += 1)));
      now += 149;
      touch(pill(container));
      expect(revived).toBe(1);
      now += 2;
      touch(pill(container));
      expect(revived).toBe(1);
    } finally {
      performance.now = realNow;
    }
  });

  test('un toucher sur une pilule montrée n’appelle jamais onRevive', () => {
    let revived = 0;
    const container = mount(stowed('shown', () => (revived += 1)));
    touch(pill(container));
    expect(revived).toBe(0);
  });

  test('revenue, elle rend la main : plus inerte, la grâce repartie de zéro', () => {
    const container = mount(stowed('stowed'));
    render(stowed('shown'));
    expect(container.querySelector('[data-kit-pill-content]')?.hasAttribute('inert')).toBe(false);
    expect(pill(container).hasAttribute('data-stowed-before')).toBe(true);
  });

  test('sans rangée, le dessus est gardé et la rangée repliée, dans le même verre', () => {
    const container = mount(
      <MeeshyGlassPill label="Appel" presence="withoutRow" above={<p data-probe-above="">Sous-titres</p>} primary={primary}>
        {tools(3)}
      </MeeshyGlassPill>,
    );
    expect(container.querySelector('[data-probe-above]')).not.toBeNull();
    expect(container.querySelector('[data-kit-pill-row]')?.hasAttribute('hidden')).toBe(true);
    expect(container.querySelectorAll('[data-kit-pill-skin]').length).toBe(1);
  });

  test('sans rangée ni dessus, la pilule ne porte plus de verre', () => {
    const container = mount(<MeeshyGlassPill label="Pilule" presence="withoutRow">{tools(3)}</MeeshyGlassPill>);
    expect(container.querySelector('[data-kit-pill-skin]')).toBeNull();
  });
});

describe('MeeshyGlassPill — le clavier', () => {
  const press = (target: Element, key: string): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    act(() => {
      target.dispatchEvent(event);
    });
    return event;
  };

  const stops = (container: HTMLElement): readonly number[] => [...toolbar(container).querySelectorAll<HTMLElement>('button')].map((button) => button.tabIndex);

  test('un seul arrêt de tabulation dans la rangée', () => {
    const container = mount(<MeeshyGlassPill label="Pilule">{tools(4)}</MeeshyGlassPill>);
    expect(stops(container)).toEqual([0, -1, -1, -1]);
  });

  test('→ va au voisin, l’arrêt de tabulation le suit, Début et Fin vont aux bouts', () => {
    const container = mount(<MeeshyGlassPill label="Pilule">{tools(4)}</MeeshyGlassPill>);
    const buttons = [...toolbar(container).querySelectorAll<HTMLElement>('button')];
    act(() => buttons[0]?.focus());
    const event = press(buttons[0] as HTMLElement, 'ArrowRight');
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(buttons[1]);
    expect(stops(container)).toEqual([-1, 0, -1, -1]);
    press(buttons[1] as HTMLElement, 'End');
    expect(document.activeElement).toBe(buttons[3]);
    press(buttons[3] as HTMLElement, 'ArrowRight');
    expect(document.activeElement).toBe(buttons[0]);
    press(buttons[0] as HTMLElement, 'ArrowLeft');
    expect(document.activeElement).toBe(buttons[3]);
    press(buttons[3] as HTMLElement, 'Home');
    expect(document.activeElement).toBe(buttons[0]);
  });

  test('Tab sort de la rangée : il n’est pas pris', () => {
    const container = mount(<MeeshyGlassPill label="Pilule">{tools(3)}</MeeshyGlassPill>);
    const first = toolbar(container).querySelector('button') as HTMLElement;
    expect(press(first, 'Tab').defaultPrevented).toBe(false);
  });

  test('en RTL, les flèches s’inversent', () => {
    const container = mount(
      <div dir="rtl" style={{ direction: 'rtl' }}>
        <MeeshyGlassPill label="Pilule">{tools(3)}</MeeshyGlassPill>
      </div>,
    );
    const buttons = [...toolbar(container).querySelectorAll<HTMLElement>('button')];
    act(() => buttons[1]?.focus());
    press(buttons[1] as HTMLElement, 'ArrowRight');
    expect(document.activeElement).toBe(buttons[0]);
  });

  test('une rangée qui arrive après la pose n’a, elle aussi, qu’un seul arrêt de tabulation', () => {
    const container = mount(<MeeshyGlassPill label="Pilule" primary={primary} />);
    render(<MeeshyGlassPill label="Pilule" primary={primary}>{tools(3)}</MeeshyGlassPill>);
    expect(stops(container)).toEqual([0, -1, -1]);
  });

  test('un bouton retiré de la rangée rend l’arrêt de tabulation au premier restant', () => {
    const container = mount(<MeeshyGlassPill label="Pilule">{tools(3)}</MeeshyGlassPill>);
    render(<MeeshyGlassPill label="Pilule">{tools(2)}</MeeshyGlassPill>);
    expect(stops(container).filter((stop) => stop === 0).length).toBe(1);
  });
});

describe('MeeshyGlassPill — rien ne se re-rend pour rien', () => {
  const counted = () => {
    const calls = { rows: 0 };
    const row = (size: MeeshyGlassPillSize): ReactNode => {
      calls.rows += 1;
      return tools(3)(size);
    };
    return { calls, row };
  };

  test('la rangée ne se re-rend pas quand la présence change', () => {
    const { calls, row } = counted();
    mount(<MeeshyGlassPill label="Pilule">{row}</MeeshyGlassPill>);
    const before = calls.rows;
    render(<MeeshyGlassPill label="Pilule" presence="stowed">{row}</MeeshyGlassPill>);
    render(<MeeshyGlassPill label="Pilule" presence="shown">{row}</MeeshyGlassPill>);
    expect(calls.rows).toBe(before);
  });

  test('la rangée ne se re-rend pas quand le ton change', () => {
    const { calls, row } = counted();
    const tonal = (tone: MeeshyGlassTone) => (
      <MeeshyGlassPill label="Pilule" tone={tone}>
        {row}
      </MeeshyGlassPill>
    );
    mount(tonal('deep'));
    const before = calls.rows;
    render(tonal('plain'));
    render(tonal('onLight'));
    expect(calls.rows).toBe(before);
  });

  test('la rangée se re-rend quand la taille retenue change, une seule fois', () => {
    const { calls, row } = counted();
    measureWith({ hostWidth: 366 });
    mount(<MeeshyGlassPill label="Pilule">{row}</MeeshyGlassPill>);
    const before = calls.rows;
    measureWith({ hostWidth: 150 });
    render(<MeeshyGlassPill label="Pilule">{row}</MeeshyGlassPill>);
    expect(calls.rows - before).toBeLessThanOrEqual(2);
  });

  test('l’appui d’un bouton ne re-rend pas la pilule', () => {
    const { calls, row } = counted();
    const container = mount(<MeeshyGlassPill label="Pilule">{row}</MeeshyGlassPill>);
    const before = calls.rows;
    const button = toolbar(container).querySelector('button') as HTMLElement;
    act(() => {
      button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      button.dispatchEvent(new Event('pointerup', { bubbles: true }));
    });
    expect(calls.rows).toBe(before);
  });
});

describe('MeeshyGlassPillDock — l’ancrage', () => {
  test('en bas au centre, à 12 des bords et à max(zone sûre + 12, 28) du bas', () => {
    const container = mount(
      <MeeshyGlassPillDock>
        <MeeshyGlassPill label="Pilule">{tools(3)}</MeeshyGlassPill>
      </MeeshyGlassPillDock>,
    );
    const dock = container.querySelector<HTMLElement>('[data-kit-pill-dock]');
    expect(dock?.style.getPropertyValue('--kit-pill-side')).toBe('0.75rem');
    expect(dock?.style.getPropertyValue('--kit-pill-bottom-gap')).toBe('0.75rem');
    expect(dock?.style.getPropertyValue('--kit-pill-min-bottom')).toBe('1.75rem');
    expect(code(css)).toMatch(/--kit-pill-stow-margin:\s*max\(calc\(env\(safe-area-inset-bottom, 0px\) \+ var\(--kit-pill-bottom-gap\)\), var\(--kit-pill-min-bottom\)\)/);
  });

  test('les marges se règlent', () => {
    const container = mount(
      <MeeshyGlassPillDock bottomGap={20} minimumBottom={40} sideMargin={16}>
        <MeeshyGlassPill label="Pilule">{tools(3)}</MeeshyGlassPill>
      </MeeshyGlassPillDock>,
    );
    const dock = container.querySelector<HTMLElement>('[data-kit-pill-dock]');
    expect(dock?.style.getPropertyValue('--kit-pill-side')).toBe('1rem');
    expect(dock?.style.getPropertyValue('--kit-pill-bottom-gap')).toBe('1.25rem');
    expect(dock?.style.getPropertyValue('--kit-pill-min-bottom')).toBe('2.5rem');
  });

  test('il ne suit jamais le clavier et ne prend aucun toucher hors de la pilule', () => {
    const dock = /\.kit-pill-dock\s*\{[^}]*\}/.exec(code(css))?.[0] ?? '';
    expect(dock).toContain('position: fixed');
    expect(dock).toContain('pointer-events: none');
    expect(dock).not.toMatch(/visualViewport|keyboard-inset/);
    expect(code(css)).toMatch(/\.kit-pill-host\s*\{[^}]*pointer-events:\s*none/);
    expect(code(css)).toMatch(/\.kit-pill\s*\{[^}]*pointer-events:\s*auto/);
  });
});

describe('la feuille de style : les mesures de la planche, aucune matière', () => {
  const declared = (name: string): number => {
    const match = new RegExp(`${name}:\\s*([\\d.]+)(rem|px|ms|%)`).exec(code(css));
    if (match === null) throw new Error(`${name} absent`);
    const value = Number(match[1]);
    return match[2] === 'rem' ? value * 16 : value;
  };

  test('chaque mesure de la feuille est celle de la recette', () => {
    expect(declared('--kit-pill-radius')).toBe(meeshyGlassPillRecipe.radius);
    expect(declared('--kit-pill-gap')).toBe(meeshyGlassPillRecipe.gap);
    expect(declared('--kit-pill-inset')).toBe(meeshyGlassPillRecipe.inset);
    expect(declared('--kit-pill-spread-inset')).toBe(meeshyGlassPillRecipe.spreadVerticalInset);
    expect(declared('--kit-pill-spread')).toBe(meeshyGlassPillRecipe.spreadMaxWidth);
    expect(declared('--kit-pill-expanded')).toBe(meeshyGlassPillRecipe.expandedMaxWidth);
    expect(declared('--kit-pill-overflow')).toBe(meeshyGlassPillRecipe.overflow);
    expect(declared('--kit-pill-edge-fade')).toBe(meeshyGlassPillRecipe.edgeFade);
    expect(declared('--kit-pill-divider-inset')).toBe(meeshyGlassPillRecipe.dividerInset);
    expect(declared('--kit-pill-divider-height')).toBe(meeshyGlassPillRecipe.dividerHeight);
    expect(declared('--kit-pill-divider-opacity') / 100).toBe(meeshyGlassPillRecipe.dividerOpacity);
    expect(declared('--kit-pill-stow-ms')).toBe(meeshyGlassPillRecipe.stowMs);
    expect(declared('--kit-pill-side')).toBe(meeshyGlassPillRecipe.sideMargin);
    expect(declared('--kit-pill-bottom-gap')).toBe(meeshyGlassPillRecipe.bottomGap);
    expect(declared('--kit-pill-min-bottom')).toBe(meeshyGlassPillRecipe.minimumBottom);
    expect(code(css)).toContain(`--kit-pill-ease: cubic-bezier(${meeshyGlassPillRecipe.easing.join(', ')})`);
    expect(VECTORS.recipe.restingHeight).toBe(meeshyGlassPillRecipe.restingHeight);
  });

  test('l’enfoncement est celui de la planche : la rangée tient 64 avec des boutons de 48', () => {
    expect(meeshyGlassPillRecipe.sizes[0] + 2 * declared('--kit-pill-inset')).toBe(meeshyGlassPillRecipe.restingHeight);
  });

  const sources = [
    ['meeshy-glass-pill.tsx', readFileSync(join(KIT, 'meeshy-glass-pill.tsx'), 'utf8')],
    ['meeshy-glass-pill-recipe.ts', readFileSync(join(KIT, 'meeshy-glass-pill-recipe.ts'), 'utf8')],
    ['meeshy-glass-pill-morph.ts', readFileSync(join(KIT, 'meeshy-glass-pill-morph.ts'), 'utf8')],
    ['kit-glass-pill.css', css],
  ] as const;

  sources.forEach(([name, text]) =>
    test(`${name} : ni flou d’arrière-plan, ni Liquid Glass, ni classe de verre en dur`, () => {
      expect(code(text)).not.toMatch(/backdrop-filter|backdropFilter|backdrop-blur|glassEffect|adaptiveGlass/);
      expect(code(text)).not.toMatch(/['"`]glass['"`]|[\s'"`.]glass-(?:prominent|card|accent|call[\w-]*|tone|touch|scope|group)\b/);
    }),
  );

  sources.forEach(([name, text]) =>
    test(`${name} : aucune couleur en dur`, () => {
      expect(code(text)).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/);
      if (name.endsWith('.css')) expect(code(text)).not.toMatch(/\b(?:white|black)\b(?!-)/);
      expect(code(text)).not.toMatch(/border-radius:\s*[\d.]+(?:px|rem|%)/);
    }),
  );

  test('seules des propriétés de composition s’animent', () => {
    const transitions = [...code(css).matchAll(/transition(?:-property)?:\s*([^;}]+);/g)].flatMap((match) => (match[1] ?? '').split(',').map((part) => part.trim().split(/\s+/)[0] ?? ''));
    expect(transitions.length).toBeGreaterThan(0);
    transitions.forEach((name) => expect(['opacity', 'transform', 'visibility']).toContain(name));
    const animated = [...code(css).matchAll(/@keyframes[^{]+\{([\s\S]*?)\n\}/g)].flatMap((match) => [...(match[1] ?? '').matchAll(/([a-z-]+):/g)].map((property) => property[1] ?? ''));
    animated.filter((property) => !['from', 'to'].includes(property)).forEach((property) => expect(['opacity', 'visibility', 'transform']).toContain(property));
  });

  test('le retrait garde la grâce du fondu avant de retirer le contenu du rendu', () => {
    const stowedRule = /\.kit-pill\[data-presence='stowed'\]\s*\{[^}]*\}/.exec(code(css))?.[0] ?? '';
    expect(stowedRule).toContain('visibility: hidden');
    expect(stowedRule).toContain('visibility 0s linear var(--kit-pill-stow-ms)');
    expect(stowedRule).toContain('translateY(calc(var(--kit-pill-extent, 0px) + var(--kit-pill-stow-margin, 0px)))');
  });

  test('« réduire les animations » : un fondu court sans déplacement', () => {
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(reduced).toContain('--reduced-fade: 150ms');
    expect(reduced).toContain('transform: none');
    expect(reduced).toContain('kit-pill-fade-out');
  });

  test('un toucher à moins de 8 du bord reste à la pilule', () => {
    expect(code(css)).toMatch(/\.kit-pill::before\s*\{[^}]*inset:\s*calc\(-1 \* var\(--kit-pill-overflow\)\)/);
  });

  test('le défilement de bord est un masque de luminance posé sur la rangée, jamais sur le verre', () => {
    const scrolling = /\.kit-pill__buttons\[data-scrolls\]\s*\{[^}]*\}/.exec(code(css))?.[0] ?? '';
    expect(scrolling).toContain('mask-image: linear-gradient(to right, transparent');
    expect(scrolling).toContain('overflow-x: auto');
  });
});

describe('le moteur du morphisme', () => {
  test('le moteur est un chunk à part, chargé par import() — le composant ne l’importe jamais en statique', () => {
    const source = readFileSync(join(KIT, 'meeshy-glass-pill.tsx'), 'utf8');
    expect(source).not.toMatch(/from '\.\/meeshy-glass-pill-morph'/);
    expect(source).toContain("import('./meeshy-glass-pill-morph')");
  });

  test('il n’anime que la transformation et l’opacité', async () => {
    const engine = await import('./meeshy-glass-pill-morph');
    const calls: { readonly target: string; readonly frames: readonly Keyframe[]; readonly ms: number }[] = [];
    const box = document.createElement('div');
    const skin = document.createElement('span');
    let width = 172;
    let height = 64;
    Object.defineProperty(box, 'offsetWidth', { get: () => width });
    Object.defineProperty(box, 'offsetHeight', { get: () => height });
    const animate = (target: string) => (frames: Keyframe[], options: KeyframeAnimationOptions) => {
      calls.push({ target, frames, ms: Number(options.duration) });
      return { cancel: () => undefined, finished: Promise.resolve(), onfinish: null } as unknown as Animation;
    };
    box.animate = animate('box');
    skin.animate = animate('skin');
    const observers: (() => void)[] = [];
    const realObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) {
        observers.push(callback);
      }
      observe(): void {}
      disconnect(): void {}
    } as unknown as typeof ResizeObserver;
    try {
      const handle = engine.createMeeshyGlassPillMorph(box, skin);
      expect(calls.length).toBe(0);
      width = 366;
      height = 200;
      observers.forEach((callback) => callback());
      expect(calls.length).toBe(1);
      expect(calls[0]?.target).toBe('skin');
      expect(calls[0]?.ms).toBe(260);
      expect(Object.keys(calls[0]?.frames[0] ?? {})).toEqual(['transform']);
      handle.dispose();
    } finally {
      globalThis.ResizeObserver = realObserver;
    }
  });
});

describe('le moteur du morphisme est prêt avant le premier dessus', () => {
  type Idle = { readonly scheduled: (() => void)[]; readonly cancelled: number[] };

  const withIdle = async (run: (idle: Idle) => Promise<void>): Promise<void> => {
    const idle: Idle = { scheduled: [], cancelled: [] };
    const host = window as unknown as { requestIdleCallback?: unknown; cancelIdleCallback?: unknown };
    const saved = { request: host.requestIdleCallback, cancel: host.cancelIdleCallback };
    host.requestIdleCallback = (callback: () => void): number => idle.scheduled.push(callback);
    host.cancelIdleCallback = (id: number): void => void idle.cancelled.push(id);
    try {
      await run(idle);
    } finally {
      host.requestIdleCallback = saved.request;
      host.cancelIdleCallback = saved.cancel;
    }
  };

  test('une pilule sans dessus charge le moteur au repos du navigateur, une seule fois', async () => {
    await withIdle(async (idle) => {
      const fresh = (await import('./meeshy-glass-pill?idle=load')) as typeof import('./meeshy-glass-pill');
      mount(<fresh.MeeshyGlassPill label="Pilule">{tools(3)}</fresh.MeeshyGlassPill>);
      expect(idle.scheduled.length).toBe(1);
      await act(async () => {
        idle.scheduled[0]?.();
        await fresh.loadMeeshyGlassPillMorph();
      });
      mount(<fresh.MeeshyGlassPill label="Pilule">{tools(2)}</fresh.MeeshyGlassPill>);
      expect(idle.scheduled.length).toBe(1);
    });
  });

  test('une pilule quittée avant le repos du navigateur ne laisse rien en attente', async () => {
    await withIdle(async (idle) => {
      const fresh = (await import('./meeshy-glass-pill?idle=leave')) as typeof import('./meeshy-glass-pill');
      mount(<fresh.MeeshyGlassPill label="Pilule">{tools(3)}</fresh.MeeshyGlassPill>);
      render(<div />);
      expect(idle.cancelled).toEqual([1]);
    });
  });
});

describe('l’entrée du catalogue', () => {
  test('chaque état de la planche se rend avec une seule pilule et un seul verre', () => {
    for (const state of entryK10.states) {
      const container = mount(<div>{contentK10(state)}</div>);
      expect(container.querySelectorAll('[data-kit-pill]').length).toBe(1);
      expect(container.querySelectorAll('.glass-tone:not([data-glass-nested])').length).toBeGreaterThanOrEqual(1);
    }
  });

  test('les identifiants d’état sont ceux des deux autres plateformes', () => {
    expect(entryK10.states.map((state) => state.id)).toEqual([
      'repos-vide',
      'repos',
      'ouvert',
      'clair',
      'en-cours',
      'objet',
      'texte',
      'retouche-video',
      'agrandie',
      'sans-rangee',
      'repartie',
      'defilement',
      'retrait',
    ]);
  });

  test('la bascule « ranger » joue le retrait, et un toucher sur la pilule rangée la rappelle', () => {
    const state = entryK10.states.find((entry) => entry.id === 'retrait');
    if (state === undefined) throw new Error('état absent');
    const container = mount(<div>{contentK10(state)}</div>);
    const toggle = container.querySelector<HTMLElement>('[data-kit-pill-stow-toggle]');
    act(() => toggle?.click());
    expect(pill(container).getAttribute('data-presence')).toBe('stowed');
    act(() => {
      pill(container).dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(pill(container).getAttribute('data-presence')).toBe('shown');
  });
});
