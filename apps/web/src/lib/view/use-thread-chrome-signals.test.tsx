import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useRef } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import type { Virtualizer } from '@tanstack/react-virtual';

import type { ConversationReadingMode } from '@meeshy/shared/types/reading-modes';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { SCROLL_TO_BOTTOM_FRAMES } from './pin-to-bottom';
import { setThreadSearchOpen } from './thread-search-open';
import { useThreadChromeSignals, type ThreadChromeSignals } from './use-thread-chrome-signals';
import type { Message } from '@/lib/api/types';
import type { PlacedMessage } from '@/lib/grouping';

/**
 * TÉMOIN DE COMPOSITION (#5774, travail 3/3) — les PRIMITIVES que ce hook
 * compose sont déjà testées séparément (`use-thread-chrome.test.tsx`,
 * `thread-chrome.test.ts`, `unread-below.test.ts`) : ce fichier ne prouve
 * que le CÂBLAGE — l'ordre et les valeurs qui traversent d'une primitive à
 * l'autre — patron `use-audio-playback.test.tsx`.
 *
 * `clientHeight`/`scrollTop` sont des propriétés RÉELLES du DOM que
 * happy-dom ne calcule pas depuis un layout : on les pose via
 * `Object.defineProperty` sur le nœud RÉEL une fois monté, puis on
 * DÉCLENCHE l'effet qui les lit (`dispatchEvent('scroll')`) — jamais une
 * valeur mockée à la place du nœud.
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

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

const messageOf = (id: string, senderId: string, content = 'contenu'): Message =>
  ({ id, senderId, content, originalLanguage: 'fr', translations: [] }) as unknown as Message;

function fakeVirtualizer(params: {
  readonly totalSize: number;
  readonly items: readonly { readonly index: number; readonly start: number; readonly end: number }[];
  readonly scrollToIndex: (index: number, options?: unknown) => void;
}): Virtualizer<HTMLElement, Element> {
  return {
    getTotalSize: () => params.totalSize,
    getVirtualItems: () => params.items.map((i) => ({ ...i, size: i.end - i.start, key: i.index, lane: 0 })),
    scrollToIndex: params.scrollToIndex,
  } as unknown as Virtualizer<HTMLElement, Element>;
}

function mount(params: {
  readonly placed: readonly PlacedMessage[];
  readonly messages: readonly Message[];
  readonly viewerId: string;
  readonly group: boolean;
  readonly items: readonly { readonly index: number; readonly start: number; readonly end: number }[];
  readonly totalSize: number;
  readonly scrollToIndex?: (index: number, options?: unknown) => void;
  readonly noteProgrammaticScroll?: () => void;
  readonly mode?: ConversationReadingMode;
  readonly detached?: { readonly onReturnToPresent: () => void };
  readonly conversationId?: string;
}): { scroller: HTMLElement; setGeometry: (g: { scrollTop: number; clientHeight: number }) => void; signals: () => ThreadChromeSignals } {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  let captured!: ThreadChromeSignals;

  function Harness() {
    const scroller = useRef<HTMLElement | null>(null);
    const signals = useThreadChromeSignals({
      scroller,
      mode: params.mode ?? 'focal',
      placed: params.placed,
      virtualizer: fakeVirtualizer({
        totalSize: params.totalSize,
        items: params.items,
        scrollToIndex: params.scrollToIndex ?? (() => {}),
      }),
      messages: params.messages,
      viewerId: params.viewerId,
      group: params.group,
      readerLanguages: ['fr'],
      noteProgrammaticScroll: params.noteProgrammaticScroll ?? (() => {}),
      ...(params.detached === undefined ? {} : { detached: true, onReturnToPresent: params.detached.onReturnToPresent }),
      ...(params.conversationId === undefined ? {} : { conversationId: params.conversationId }),
    });
    captured = signals;
    return (
      <div ref={signals.host}>
        <main ref={scroller as React.RefObject<HTMLElement>} data-testid="scroller" />
      </div>
    );
  }

  act(() => {
    root.render(<Harness />);
  });

  const scroller = container.querySelector('[data-testid="scroller"]') as HTMLElement;
  // `scrollTop` reste ÉCRIVABLE, comme dans un vrai DOM : le bouton « revenir
  // en bas » l'écrit, et une propriété figée par `value` faisait lever cette
  // écriture HORS du témoin (« Attempted to assign to readonly property »).
  let top = 0;
  const setGeometry = (g: { scrollTop: number; clientHeight: number }) => {
    top = g.scrollTop;
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value;
      },
    });
    Object.defineProperty(scroller, 'clientHeight', { value: g.clientHeight, configurable: true });
    act(() => {
      scroller.dispatchEvent(new Event('scroll'));
    });
  };

  return { scroller, setGeometry, signals: () => captured };
}

describe('useThreadChromeSignals — composition (#5774, travail 3/3)', () => {
  test('dayPillLabel vient de stickyDayOf : ouvreur trouvé en remontant depuis la tête visible', () => {
    const placed: readonly PlacedMessage[] = [
      { message: messageOf('m1', 'other'), head: true, tail: false, opensDay: 'Aujourd’hui' },
      { message: messageOf('m2', 'other'), head: false, tail: true, opensDay: null },
    ];
    const { setGeometry, signals } = mount({
      placed,
      messages: placed.map((p) => p.message),
      viewerId: 'v1',
      group: false,
      items: [
        { index: 0, start: 3900, end: 3988 },
        { index: 1, start: 3988, end: 4076 },
      ],
      totalSize: 5000,
    });
    // `dayPillLabel` se recalcule au RENDU que déclenche `nearBottom` en
    // changeant de verdict (distance 200, la borne exacte -> `false`) : le
    // même mécanisme que l'écran réel (« recalculée à chaque rendu
    // déclenché par le virtualiseur »). scrollOffset 4000 : la tête visible
    // est l'item 1 (3988 <= 4000 < 4076), qui n'ouvre pas de jour -> le
    // libellé est celui de l'OUVREUR (item 0).
    setGeometry({ scrollTop: 4000, clientHeight: 800 });
    expect(signals().dayPillLabel).toBe('Aujourd’hui');
  });

  test('geste sous le seuil de 200 px du bas -> bouton visible ; au-delà -> masqué', () => {
    const placed: readonly PlacedMessage[] = [{ message: messageOf('m1', 'v1'), head: true, tail: true, opensDay: 'Aujourd’hui' }];
    const { setGeometry, signals } = mount({
      placed,
      messages: placed.map((p) => p.message),
      viewerId: 'v1',
      group: false,
      items: [{ index: 0, start: 0, end: 88 }],
      totalSize: 5000,
    });

    // distance = 5000 - 4000 - 800 = 200 -> PAS pres du bas (borne exclue).
    setGeometry({ scrollTop: 4000, clientHeight: 800 });
    expect(signals().scrollButtonVisible).toBe(true);

    // distance = 5000 - 4200 - 800 = 0 -> pres du bas.
    setGeometry({ scrollTop: 4200, clientHeight: 800 });
    expect(signals().scrollButtonVisible).toBe(false);
  });

  /**
   * RÉGRESSION revue #5774, défaut majeur 6 — le Résumé Vivant N'A PAS de
   * liste qui défile (`chromeHiding` l'exclut déjà) : `nearBottom` y reste
   * figé à sa DERNIÈRE valeur connue (`scrollButtonVisible: !nearBottom`
   * seul ne le sait pas), et le bouton restait monté, chevauchant le CTA
   * « Reprendre le fil » — mesuré : `elementFromPoint` au-dessus du CTA
   * rendait le bouton, pas le CTA (`.thread-scroll-to-bottom`).
   */
  test('mode summary -> scrollButtonVisible toujours FAUX, quel que soit nearBottom', () => {
    const placed: readonly PlacedMessage[] = [{ message: messageOf('m1', 'v1'), head: true, tail: true, opensDay: 'Aujourd’hui' }];
    const { setGeometry, signals } = mount({
      placed,
      messages: placed.map((p) => p.message),
      viewerId: 'v1',
      group: false,
      items: [{ index: 0, start: 0, end: 88 }],
      totalSize: 5000,
      mode: 'summary',
    });

    // distance = 5000 - 4000 - 800 = 200 -> loin du bas, mais mode summary.
    setGeometry({ scrollTop: 4000, clientHeight: 800 });
    expect(signals().scrollButtonVisible).toBe(false);
  });

  /**
   * REVUE #5774 : ce témoin épinglait `virtualizer.scrollToIndex(dernier,
   * { align: 'end' })` — la fin du dernier ITEM, qui laisse le
   * `padding-bottom` de `main` sous la fenêtre. Le geste demandé est le bas
   * du DÉFILEUR, et c'est la MÊME loi que l'ouverture du fil
   * (`lib/view/pin-to-bottom.ts`).
   */
  test('onScrollToBottom annonce le défilement PROGRAMMÉ et pose le fil au bas EXACT du défileur', async () => {
    let noted = 0;
    const placed: readonly PlacedMessage[] = [
      { message: messageOf('m1', 'other'), head: true, tail: false, opensDay: 'Aujourd’hui' },
      { message: messageOf('m2', 'other'), head: false, tail: true, opensDay: null },
    ];
    const { signals } = mount({
      placed,
      messages: placed.map((p) => p.message),
      viewerId: 'v1',
      group: false,
      items: [
        { index: 0, start: 0, end: 88 },
        { index: 1, start: 88, end: 176 },
      ],
      totalSize: 176,
      scrollToIndex: () => {
        throw new Error('scrollToIndex ne doit plus porter le retour en bas (jumelle retirée)');
      },
      noteProgrammaticScroll: () => {
        noted += 1;
      },
    });

    const scroller = container.querySelector('[data-testid="scroller"]') as HTMLElement;
    let top = 0;
    Object.defineProperty(scroller, 'scrollHeight', { value: 4321, configurable: true });
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value;
      },
    });

    act(() => {
      signals().onScrollToBottom();
    });
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    });

    expect(top).toBe(4321);
    expect(noted).toBe(1);
  });

  /**
   * #7420 — UNE FENÊTRE ANCRÉE LOIN DU PRÉSENT garde le bouton « revenir en
   * bas » même posée sur son propre bas (`isInJumpedState` iOS,
   * `showsScrollToBottomButton`) : le bas de la fenêtre n'est pas le bas du
   * fil. Le toucher REVIENT AU PRÉSENT (`returnToLatest`), puis pose le fil en bas.
   */
  test('fenêtre détachée : bouton visible même au bas de la fenêtre, et son toucher revient au présent', () => {
    let returned = 0;
    const placed: readonly PlacedMessage[] = [{ message: messageOf('m1', 'v1'), head: true, tail: true, opensDay: 'Aujourd’hui' }];
    const { setGeometry, signals } = mount({
      placed,
      messages: placed.map((p) => p.message),
      viewerId: 'v1',
      group: false,
      items: [{ index: 0, start: 0, end: 88 }],
      totalSize: 5000,
      detached: { onReturnToPresent: () => (returned += 1) },
    });
    setGeometry({ scrollTop: 4200, clientHeight: 800 });
    expect(signals().scrollButtonVisible).toBe(true);
    act(() => {
      signals().onScrollToBottom();
    });
    expect(returned).toBe(1);
  });

  /**
   * L'ANCRAGE NE SURVIT PAS AU FIL — `pinToBottom` rend son `cancel`, que le
   * bouton jetait : les images restantes écrivaient encore `scrollTop` après
   * le démontage, et levaient HORS du témoin (« Attempted to assign to
   * readonly property », `pin-to-bottom.ts`, journal de « Test web », run
   * 38119734883).
   */
  function countScrollWrites(scroller: HTMLElement): () => number {
    let writes = 0;
    Object.defineProperty(scroller, 'scrollHeight', { value: 4321, configurable: true });
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => 0,
      set: () => {
        writes += 1;
      },
    });
    return () => writes;
  }

  async function letFramesRun(): Promise<void> {
    await act(async () => {
      for (let frame = 0; frame < SCROLL_TO_BOTTOM_FRAMES * 3; frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
      }
    });
  }

  test('démonter le fil en plein ancrage : aucune image n’écrit plus dans le défileur quitté', async () => {
    const placed: readonly PlacedMessage[] = [{ message: messageOf('m1', 'v1'), head: true, tail: true, opensDay: 'Aujourd’hui' }];
    const { scroller, signals } = mount({
      placed,
      messages: placed.map((p) => p.message),
      viewerId: 'v1',
      group: false,
      items: [{ index: 0, start: 0, end: 88 }],
      totalSize: 88,
    });
    const writes = countScrollWrites(scroller);

    act(() => {
      signals().onScrollToBottom();
    });
    act(() => {
      root.unmount();
    });
    await letFramesRun();

    expect(writes()).toBe(0);
  });

  test('deux touchers rapprochés : un seul ancrage écrit, le premier est annulé', async () => {
    const placed: readonly PlacedMessage[] = [{ message: messageOf('m1', 'v1'), head: true, tail: true, opensDay: 'Aujourd’hui' }];
    const { scroller, signals } = mount({
      placed,
      messages: placed.map((p) => p.message),
      viewerId: 'v1',
      group: false,
      items: [{ index: 0, start: 0, end: 88 }],
      totalSize: 88,
    });
    const writes = countScrollWrites(scroller);

    act(() => {
      signals().onScrollToBottom();
      signals().onScrollToBottom();
    });
    await letFramesRun();

    expect(writes()).toBe(SCROLL_TO_BOTTOM_FRAMES);
  });

  test('scrollButtonSenderName : jamais renseigné hors GROUPE (DM)', () => {
    const placed: readonly PlacedMessage[] = [{ message: messageOf('m1', 'other'), head: true, tail: true, opensDay: 'Aujourd’hui' }];
    const { signals } = mount({
      placed,
      messages: placed.map((p) => p.message),
      viewerId: 'v1',
      group: false,
      items: [{ index: 0, start: 0, end: 88 }],
      totalSize: 88,
    });
    expect(signals().scrollButtonSenderName).toBeNull();
  });
});

describe('useThreadChromeSignals — la recherche ouverte garde l’en-tête pendant le défilement', () => {
  const swipe = (scroller: HTMLElement) =>
    act(() => {
      scroller.dispatchEvent(new Event('touchstart'));
      scroller.dispatchEvent(new Event('scroll'));
    });
  const placed: readonly PlacedMessage[] = [{ message: messageOf('m1', 'other'), head: true, tail: true, opensDay: null }];
  const base = { placed, messages: [messageOf('m1', 'other')], viewerId: 'me', group: false, items: [{ index: 0, start: 0, end: 80 }], totalSize: 4000, mode: 'focal' as const, conversationId: 'c-recherche' };

  test('recherche fermée : le geste masque l’en-tête (témoin de contrôle)', () => {
    setThreadSearchOpen('c-recherche', false);
    const { scroller, signals } = mount(base);
    swipe(scroller);
    expect(signals().host.current?.dataset.chromeHeader).toBe('entire');
  });

  test('recherche ouverte : l’en-tête, sa loupe et son panneau restent montés et visibles', () => {
    setThreadSearchOpen('c-recherche', true);
    const { scroller, signals } = mount(base);
    swipe(scroller);
    expect(signals().host.current?.dataset.chromeHeader).toBeUndefined();
    setThreadSearchOpen('c-recherche', false);
  });

  test('la recherche d’une AUTRE conversation ne touche pas ce fil', () => {
    setThreadSearchOpen('c-autre', true);
    const { scroller, signals } = mount(base);
    swipe(scroller);
    expect(signals().host.current?.dataset.chromeHeader).toBe('entire');
    setThreadSearchOpen('c-autre', false);
  });
});
