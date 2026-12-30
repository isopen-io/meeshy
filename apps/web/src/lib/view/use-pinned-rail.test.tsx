import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useRef } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import {
  PINNED_BAND_HEIGHT,
  PINNED_BAND_INSET_VAR,
  PINNED_RAIL_RELEASE_RATIO,
  PINNED_RAIL_REVEAL_RATIO,
  pinnedBandHeight,
} from '@/lib/lens/pinned-rail';
import { stubGlobal, type RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { usePinnedRail } from './use-pinned-rail';

/**
 * `usePinnedRail` — LE SEUL CHEMIN D'UN ÉCRAN VERS SA BANDE ÉPINGLÉE (#24573).
 *
 * La liste et le fil répétaient trois gestes : observer le grand rail avec les
 * deux seuils de la loi, en tirer un booléen, publier le retrait du chrome
 * collant. Rien ne disait que ce booléen devait AUSSI compter les anneaux, et
 * la bande se révélait vide chez qui n'a aucune story à montrer. Le crochet
 * tient les trois gestes et la loi ensemble ; la garde de source, en bas,
 * refuse qu'un écran les refasse à la main.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

type Recorded = {
  readonly callback: IntersectionObserverCallback;
  readonly options: IntersectionObserverInit | undefined;
  readonly observed: Element[];
};

const observers: Recorded[] = [];

class FakeIntersectionObserver {
  private readonly slot: Recorded;
  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.slot = { callback, options, observed: [] };
    observers.push(this.slot);
  }
  observe(el: Element) {
    this.slot.observed.push(el);
  }
  unobserve() {}
  disconnect() {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

type Mounted = { readonly root: Root; readonly container: HTMLDivElement };

const mounted: Mounted[] = [];
const restores: RendreGlobal[] = [];

beforeEach(() => {
  observers.length = 0;
  restores.push(stubGlobal(globalThis, 'IntersectionObserver', FakeIntersectionObserver));
});

afterEach(() => {
  mounted.splice(0).forEach(({ root, container }) => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });
  restores.splice(0).forEach((rendre) => rendre());
});

function Host({ ringCount, decorated = false }: { readonly ringCount: number; readonly decorated?: boolean }) {
  const scrollport = useRef<HTMLDivElement | null>(null);
  const { pinned, observe } = usePinnedRail({ root: scrollport, ringCount, decorated });
  return (
    <div ref={scrollport}>
      <div ref={observe} data-testid="grand-rail" />
      <span data-testid="pinned">{String(pinned)}</span>
    </div>
  );
}

function mount(ringCount: number): Mounted {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => {
    root.render(<Host ringCount={ringCount} />);
  });
  const entry = { root, container };
  mounted.push(entry);
  return entry;
}

function scrollGrandRailOut(): void {
  const slot = observers[observers.length - 1];
  const target = slot?.observed[0];
  if (slot === undefined || target === undefined) throw new Error('IntersectionObserver non armé');
  act(() => {
    slot.callback([{ intersectionRatio: 0, target } as unknown as IntersectionObserverEntry], slot as unknown as IntersectionObserver);
  });
}

const pinnedOf = ({ container }: Mounted): string | null | undefined =>
  container.querySelector('[data-testid="pinned"]')?.textContent;
const publishedInset = (): string => document.documentElement.style.getPropertyValue(PINNED_BAND_INSET_VAR);

describe('usePinnedRail — la bande, son booléen et son retrait d’un seul geste (#24573)', () => {
  test('le grand rail est observé avec les deux seuils de la loi', () => {
    mount(3);
    expect(observers[observers.length - 1]?.options?.threshold).toEqual([
      PINNED_RAIL_REVEAL_RATIO,
      PINNED_RAIL_RELEASE_RATIO,
    ]);
  });

  test('grand rail sorti, des anneaux à montrer : la bande se révèle et le chrome collant descend de sa hauteur', () => {
    const screen = mount(3);
    scrollGrandRailOut();
    expect(pinnedOf(screen)).toBe('true');
    expect(publishedInset()).toBe(`${PINNED_BAND_HEIGHT}px`);
  });

  test('un cadre qui paraît dans la bande la grandit, et le chrome collant descend d’autant (#20532)', () => {
    const screen = mount(3);
    scrollGrandRailOut();
    act(() => {
      screen.root.render(<Host ringCount={3} decorated />);
    });
    expect(publishedInset()).toBe(`${pinnedBandHeight(true)}px`);
  });

  test('grand rail sorti, AUCUN anneau : ni bande, ni retrait — rien ne descend pour une rangée vide', () => {
    const screen = mount(0);
    scrollGrandRailOut();
    expect(pinnedOf(screen)).toBe('false');
    expect(publishedInset()).toBe('0px');
  });

  test('les anneaux qui arrivent APRÈS le défilement révèlent la bande sans attendre un autre geste', () => {
    const screen = mount(0);
    scrollGrandRailOut();
    act(() => {
      screen.root.render(<Host ringCount={2} />);
    });
    expect(pinnedOf(screen)).toBe('true');
    expect(publishedInset()).toBe(`${PINNED_BAND_HEIGHT}px`);
  });
});

const SOURCE_ROOT = new URL('../..', import.meta.url).pathname;
const HOOK = 'lib/view/use-pinned-rail.ts';

const sourcesUnder = (directory: string): readonly string[] =>
  readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return sourcesUnder(path);
    return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [path] : [];
  });

const sourcesMatching = (pattern: RegExp): readonly string[] =>
  sourcesUnder(SOURCE_ROOT)
    .filter((path) => pattern.test(readFileSync(path, 'utf8')))
    .map((path) => relative(SOURCE_ROOT, path))
    .sort();

describe('usePinnedRail — aucun écran ne refait les trois gestes à la main (#24573)', () => {
  test('le balayage lit bien les sources de l’application', () => {
    expect(sourcesUnder(SOURCE_ROOT).length).toBeGreaterThan(500);
  });

  test('tout écran qui monte un grand rail de stories passe par le crochet', () => {
    const hosts = sourcesMatching(/<StoryRail\b[^>]*variant="grande"/);
    const users = sourcesMatching(/\busePinnedRail\(/).filter((path) => path !== HOOK);
    expect(hosts.length).toBeGreaterThanOrEqual(2);
    expect(users).toEqual(hosts);
  });

  test('les seuils de la bande ne s’appliquent qu’ici : aucun autre appelant ne les passe à un observateur', () => {
    expect(sourcesMatching(/revealRatio:\s*PINNED_RAIL_REVEAL_RATIO/)).toEqual([HOOK]);
  });

  test('le retrait du chrome collant n’a qu’un écrivain : le crochet', () => {
    expect(sourcesMatching(/\busePinnedBandInset\(/).filter((path) => path !== 'lib/view/use-pinned-band-inset.ts')).toEqual([HOOK]);
  });
});
