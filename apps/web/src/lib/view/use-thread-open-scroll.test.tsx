import { useRef } from 'react';
import type { Virtualizer } from '@tanstack/react-virtual';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useThreadOpenScroll } from './use-thread-open-scroll';
import type { UnreadBoundarySnapshot } from './unread-boundary';
import type { PlacedLike } from './unread-separator';

/**
 * **L'OUVERTURE SUR LE SÉPARATEUR NE DÉPEND PAS DE L'ORDRE D'ARRIVÉE DES DEUX
 * REQUÊTES DU FIL** (#7202, W3, D-L2 — défaut trouvé en revue).
 *
 * `useThreadData` compose DEUX requêtes indépendantes (`GET /conversations/:id`
 * et `GET …/messages`) et `routes/thread.tsx` ne monte `<main ref={scroller}>`
 * qu'au `status === 'success'` — donc SEULEMENT quand les deux ont répondu.
 * Quand les MESSAGES répondent les premiers, `lastMessageId` est déjà défini
 * pendant le rendu du squelette : l'effet d'ouverture s'exécute alors avec
 * `scroller.current === null`, repart aussitôt, et ne se rejoue PLUS jamais
 * si sa seule dépendance est la queue du fil. Le fil s'ouvrait alors ni sur
 * le séparateur, ni en bas : en HAUT de la fenêtre virtualisée.
 *
 * Le témoin monte donc l'hôte dans le MÊME ordre que l'écran réel : rangées
 * connues d'abord, cadre de défilement ensuite.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

const PLACED: readonly PlacedLike[] = ['m-1', 'm-2', 'm-3'].map((id) => ({ message: { id } }));
const BOUNDARY: UnreadBoundarySnapshot = { firstUnreadId: 'm-2', unreadCount: 2 };

type Jump = { readonly index: number };

function Hote({
  ready,
  unreadBoundary,
  jumps,
  anchor,
  placed = PLACED,
  followTail,
  pins,
  trap,
  nearBottom,
  viewerId,
  rowsShown,
  jumpPending,
  aligns,
}: {
  readonly ready: boolean;
  readonly unreadBoundary: UnreadBoundarySnapshot;
  readonly jumps: Jump[];
  readonly anchor?: { readonly messageId: string | null; readonly anchored: string[] };
  readonly placed?: readonly PlacedLike[];
  readonly followTail?: boolean;
  readonly pins?: { count: number };
  readonly trap?: (element: HTMLElement) => void;
  readonly nearBottom?: boolean;
  readonly viewerId?: string;
  readonly rowsShown?: boolean;
  readonly jumpPending?: boolean;
  readonly aligns?: (string | undefined)[];
}) {
  const scroller = useRef<HTMLElement | null>(null);
  const virtualizer = useRef<Pick<Virtualizer<HTMLElement, Element>, 'scrollToIndex'>>({
    scrollToIndex: (index: number, options?: { readonly align?: string }) => {
      jumps.push({ index });
      aligns?.push(options?.align);
    },
  });

  useThreadOpenScroll({
    scroller,
    conversationId: 'c-non-lus',
    placed,
    unreadBoundary,
    ready,
    virtualizer: virtualizer.current,
    onProgrammaticScroll: () => {
      if (pins !== undefined) pins.count += 1;
    },
    ...(followTail !== undefined ? { followTail } : {}),
    ...(nearBottom !== undefined ? { nearBottom } : {}),
    ...(viewerId !== undefined ? { viewerId } : {}),
    ...(rowsShown !== undefined ? { rowsShown } : {}),
    ...(jumpPending !== undefined ? { jumpPending } : {}),
    ...(anchor !== undefined ? { anchorMessageId: anchor.messageId, onAnchor: (id: string) => anchor.anchored.push(id) } : {}),
  });

  if (!ready) return <div data-squelette />;
  const attach = (element: HTMLElement | null) => {
    if (element !== null) trap?.(element);
    scroller.current = element;
  };
  return <main ref={attach as never} data-fil />;
}

describe('useThreadOpenScroll — D-L2 tient quel que soit l’ordre d’arrivée des deux requêtes', () => {
  test('les MESSAGES arrivent avant la CONVERSATION : le fil s’ouvre quand même SUR le séparateur', async () => {
    const jumps: Jump[] = [];
    const host = await mounter.mount(<Hote ready={false} unreadBoundary={null} jumps={jumps} />);
    expect(host.querySelector('[data-fil]')).toBe(null);
    expect(jumps).toEqual([]);

    await mounter.rerender(host, <Hote ready unreadBoundary={BOUNDARY} jumps={jumps} />);

    expect(jumps).toEqual([{ index: 1 }]);
  });

  test('les deux requêtes répondent ensemble : le saut a lieu une seule fois', async () => {
    const jumps: Jump[] = [];
    const host = await mounter.mount(<Hote ready unreadBoundary={BOUNDARY} jumps={jumps} />);
    expect(jumps).toEqual([{ index: 1 }]);

    await mounter.rerender(host, <Hote ready unreadBoundary={BOUNDARY} jumps={jumps} />);
    expect(jumps).toEqual([{ index: 1 }]);
  });

  test('tout est lu : aucun saut vers un séparateur, l’ancrage en bas reprend la main', async () => {
    const jumps: Jump[] = [];
    const host = await mounter.mount(<Hote ready={false} unreadBoundary={null} jumps={jumps} />);
    await mounter.rerender(host, <Hote ready unreadBoundary={null} jumps={jumps} />);

    expect(jumps).toEqual([]);
  });
});

describe('useThreadOpenScroll — une ouverture ancrée remet le message au saut du fil (#9294)', () => {
  test('ancrée : le saut reçoit le message une fois, sans saut au séparateur', async () => {
    const jumps: Jump[] = [];
    const anchored: string[] = [];
    const anchor = { messageId: 'm-1', anchored };
    const host = await mounter.mount(<Hote ready={false} unreadBoundary={null} jumps={jumps} anchor={anchor} />);
    expect(anchored).toEqual([]);

    await mounter.rerender(host, <Hote ready unreadBoundary={BOUNDARY} jumps={jumps} anchor={anchor} />);
    await mounter.rerender(host, <Hote ready unreadBoundary={BOUNDARY} jumps={jumps} anchor={anchor} />);

    expect(anchored).toEqual(['m-1']);
    expect(jumps).toEqual([]);
  });

  test('le fil déjà ouvert, l’adresse nomme un autre message : on y va aussi, une fois (#26055)', async () => {
    const anchored: string[] = [];
    const at = (messageId: string | null) => <Hote ready unreadBoundary={null} jumps={[]} anchor={{ messageId, anchored }} />;
    const host = await mounter.mount(at(null));
    expect(anchored).toEqual([]);
    await mounter.rerender(host, at('m-1'));
    await mounter.rerender(host, at('m-1'));
    expect(anchored).toEqual(['m-1']);
    await mounter.rerender(host, at(null));
    await mounter.rerender(host, at('m-1'));
    expect(anchored).toEqual(['m-1', 'm-1']);
  });
});

/**
 * #7420 — UN FIL ANCRÉ AUTOUR D'UN MESSAGE NE SUIT PAS SA QUEUE. Sa queue y
 * change parce que la fenêtre arrive, s'étend vers le présent ou le rejoint —
 * jamais parce qu'un message vient d'arriver : s'ancrer en bas arracherait le
 * lecteur au message qu'il est venu lire. Revenu au présent, l'ancrage en bas
 * reprend la main.
 */
describe('useThreadOpenScroll — la queue d’un fil ancré ne se suit pas (#7420)', () => {
  const nextFrames = () =>
    new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const withTail = (id: string): readonly PlacedLike[] => [...PLACED, { message: { id } }];

  test('ancré : la queue qui change ne ramène pas en bas ; revenu au présent, si', async () => {
    const jumps: Jump[] = [];
    const pins = { count: 0 };
    const host = await mounter.mount(<Hote ready unreadBoundary={null} jumps={jumps} pins={pins} />);
    await nextFrames();
    expect(pins.count).toBe(1);

    await mounter.rerender(host, <Hote ready unreadBoundary={null} jumps={jumps} pins={pins} placed={withTail('m-4')} followTail={false} />);
    await nextFrames();
    expect(pins.count).toBe(1);

    await mounter.rerender(host, <Hote ready unreadBoundary={null} jumps={jumps} pins={pins} placed={withTail('m-5')} followTail />);
    await nextFrames();
    expect(pins.count).toBe(2);
  });
});

/**
 * LE CLIC D'UNE SOURIS EST UNE INTENTION, COMME LE DOIGT QUI SE POSE (CI de `dev`, run 50281986783). L'ancrage
 * d'ouverture se ré-écrit pendant vingt images ; il ne se relâchait qu'à `wheel`, `touchstart` et `keydown`. Un clic
 * sur « Lire la suite » pendant ces images dépliait le message, puis l'ancrage le renvoyait sous l'écran (591 px,
 * `check-long-message.mjs`, thème clair). Un pointeur posé — souris, stylet, doigt — relâche désormais l'ancrage.
 */
describe('useThreadOpenScroll — un pointeur posé relâche l’ancrage en bas', () => {
  test('après un pointerdown sur le fil, plus aucune écriture de défilement', async () => {
    const queued: FrameRequestCallback[] = [];
    const realRequest = globalThis.requestAnimationFrame;
    const realCancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = (callback) => queued.push(callback);
    globalThis.cancelAnimationFrame = () => {};
    const frame = () => queued.splice(0).forEach((callback) => callback(0));
    const writes = { count: 0 };
    const trap = (element: HTMLElement) =>
      Object.defineProperty(element, 'scrollTop', {
        configurable: true,
        get: () => 0,
        set: () => {
          writes.count += 1;
        },
      });
    try {
      const host = await mounter.mount(<Hote ready unreadBoundary={null} jumps={[]} trap={trap} />);
      frame();
      frame();
      expect(writes.count).toBe(2);

      host.querySelector('[data-fil]')?.dispatchEvent(new Event('pointerdown'));
      Array.from({ length: 6 }).forEach(frame);

      expect(writes.count).toBe(2);
    } finally {
      globalThis.requestAnimationFrame = realRequest;
      globalThis.cancelAnimationFrame = realCancel;
    }
  });
});

/**
 * #25129 — UN MESSAGE REÇU N'ARRACHE PAS LE LECTEUR À SON HISTORIQUE. Hors ouverture, la queue ne se suit que si le
 * lecteur la regardait AVANT qu'elle ne grandisse (`nearBottom`, le verdict du chrome), ou s'il vient d'écrire. Et
 * l'effet suit la CLÉ DE RANGÉE : l'accusé d'un envoi (id local → id serveur, même `clientMessageId`) n'est pas une
 * nouvelle queue.
 */
describe('useThreadOpenScroll — hors ouverture, la queue se suit près du bas ou après mon envoi (#25129)', () => {
  const nextFrames = () =>
    new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const VIEWER = 'u-moi';
  const received = (id: string): PlacedLike => ({ message: { id, senderId: 'u-pair' } });
  const sent = (id: string, clientMessageId: string): PlacedLike => ({ message: { id, senderId: VIEWER, clientMessageId } });
  const opened = async (pins: { count: number }, writes?: { count: number }) => {
    const trap =
      writes === undefined
        ? undefined
        : (element: HTMLElement) =>
            Object.defineProperty(element, 'scrollTop', {
              configurable: true,
              get: () => 0,
              set: () => {
                writes.count += 1;
              },
            });
    const host = await mounter.mount(<Hote ready unreadBoundary={null} jumps={[]} pins={pins} viewerId={VIEWER} nearBottom {...(trap ? { trap } : {})} />);
    await nextFrames();
    expect(pins.count).toBe(1);
    return host;
  };

  test('loin du bas + message reçu : aucune écriture de défilement', async () => {
    const pins = { count: 0 };
    const writes = { count: 0 };
    const host = await opened(pins, writes);
    host.querySelector('[data-fil]')?.dispatchEvent(new Event('pointerdown'));
    await nextFrames();
    const before = writes.count;

    await mounter.rerender(host, <Hote ready unreadBoundary={null} jumps={[]} pins={pins} viewerId={VIEWER} nearBottom={false} placed={[...PLACED, received('m-4')]} />);
    await nextFrames();

    expect(pins.count).toBe(1);
    expect(writes.count).toBe(before);
  });

  test('près du bas + message reçu : le fil suit', async () => {
    const pins = { count: 0 };
    const host = await opened(pins);

    await mounter.rerender(host, <Hote ready unreadBoundary={null} jumps={[]} pins={pins} viewerId={VIEWER} nearBottom placed={[...PLACED, received('m-4')]} />);
    await nextFrames();

    expect(pins.count).toBe(2);
  });

  test('la proximité se lit AVANT la croissance : collé en bas, une rangée plus haute que le seuil est suivie même si le verdict bascule au rendu suivant', async () => {
    const pins = { count: 0 };
    const host = await opened(pins);
    const grown = [...PLACED, received('m-4')];

    await mounter.rerender(host, <Hote ready unreadBoundary={null} jumps={[]} pins={pins} viewerId={VIEWER} nearBottom placed={grown} />);
    await mounter.rerender(host, <Hote ready unreadBoundary={null} jumps={[]} pins={pins} viewerId={VIEWER} nearBottom={false} placed={grown} />);
    await nextFrames();

    expect(pins.count).toBe(2);
  });

  test('loin du bas + MON envoi : le fil revient en bas', async () => {
    const pins = { count: 0 };
    const host = await opened(pins);

    await mounter.rerender(host, <Hote ready unreadBoundary={null} jumps={[]} pins={pins} viewerId={VIEWER} nearBottom={false} placed={[...PLACED, sent('local-1', 'cm-1')]} />);
    await nextFrames();

    expect(pins.count).toBe(2);
  });

  test('l’ACCUSÉ de mon envoi (id local → id serveur, même clé de rangée) ne relance aucun ancrage', async () => {
    const pins = { count: 0 };
    const host = await opened(pins);
    await mounter.rerender(host, <Hote ready unreadBoundary={null} jumps={[]} pins={pins} viewerId={VIEWER} nearBottom={false} placed={[...PLACED, sent('local-1', 'cm-1')]} />);
    await nextFrames();
    expect(pins.count).toBe(2);

    await mounter.rerender(host, <Hote ready unreadBoundary={null} jumps={[]} pins={pins} viewerId={VIEWER} nearBottom placed={[...PLACED, sent('m-serveur', 'cm-1')]} />);
    await nextFrames();

    expect(pins.count).toBe(2);
  });

  test('loin du bas, la dernière rangée disparaît et la queue redevient un de MES anciens messages : le fil ne bouge pas', async () => {
    const pins = { count: 0 };
    const mine = sent('m-0', 'cm-0');
    const host = await mounter.mount(<Hote ready unreadBoundary={null} jumps={[]} pins={pins} viewerId={VIEWER} nearBottom placed={[mine, received('m-9')]} />);
    await nextFrames();
    expect(pins.count).toBe(1);

    await mounter.rerender(host, <Hote ready unreadBoundary={null} jumps={[]} pins={pins} viewerId={VIEWER} nearBottom={false} placed={[mine]} />);
    await nextFrames();

    expect(pins.count).toBe(1);
  });

  test('l’OUVERTURE ne consulte pas la proximité : un fil s’ancre en bas même si le chrome dit « loin »', async () => {
    const pins = { count: 0 };
    await mounter.mount(<Hote ready unreadBoundary={null} jumps={[]} pins={pins} viewerId={VIEWER} nearBottom={false} />);
    await nextFrames();

    expect(pins.count).toBe(1);
  });
});

/**
 * #26856 — LE RÉSUMÉ NE MONTE AUCUNE RANGÉE, DONC IL NE CONSOMME PAS L'OUVERTURE. La préférence de lecture se lit
 * APRÈS le premier rendu : un fil de 26 non-lus gardé en Focal naissait en Résumé le temps d'un rendu, le saut partait
 * vers un virtualiseur éteint, et le fil restait tout en haut de sa fenêtre.
 */
describe('useThreadOpenScroll — l’ouverture attend que les rangées soient montrées (#26856)', () => {
  const nextFrames = () =>
    new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

  test('né en Résumé puis rendu en rangées : le saut au séparateur a lieu à ce moment-là, une fois', async () => {
    const jumps: Jump[] = [];
    const host = await mounter.mount(<Hote ready rowsShown={false} unreadBoundary={BOUNDARY} jumps={jumps} />);
    expect(jumps).toEqual([]);

    await mounter.rerender(host, <Hote ready rowsShown unreadBoundary={BOUNDARY} jumps={jumps} />);
    await mounter.rerender(host, <Hote ready rowsShown unreadBoundary={BOUNDARY} jumps={jumps} />);
    expect(jumps).toEqual([{ index: 1 }]);
  });

  test('sortir du Résumé vers un message précis : ce saut-là gagne, le séparateur ne le reprend pas', async () => {
    const jumps: Jump[] = [];
    const host = await mounter.mount(<Hote ready rowsShown={false} unreadBoundary={BOUNDARY} jumps={jumps} />);
    await mounter.rerender(host, <Hote ready rowsShown jumpPending unreadBoundary={BOUNDARY} jumps={jumps} />);
    await mounter.rerender(host, <Hote ready rowsShown jumpPending={false} unreadBoundary={BOUNDARY} jumps={jumps} />);
    expect(jumps).toEqual([]);
  });

  test('un aller-retour par le Résumé, fil déjà ouvert : rien ne défile', async () => {
    const jumps: Jump[] = [];
    const pins = { count: 0 };
    const host = await mounter.mount(<Hote ready rowsShown unreadBoundary={BOUNDARY} jumps={jumps} pins={pins} />);
    expect(pins.count).toBe(1);
    await mounter.rerender(host, <Hote ready rowsShown={false} unreadBoundary={BOUNDARY} jumps={jumps} pins={pins} />);
    await mounter.rerender(host, <Hote ready rowsShown unreadBoundary={BOUNDARY} jumps={jumps} pins={pins} />);
    await nextFrames();
    expect(jumps).toEqual([{ index: 1 }]);
    expect(pins.count).toBe(1);
  });

  test('le séparateur s’ouvre au MILIEU de l’écran, comme sur l’iPhone, jamais sous l’en-tête', async () => {
    const aligns: (string | undefined)[] = [];
    await mounter.mount(<Hote ready unreadBoundary={BOUNDARY} jumps={[]} aligns={aligns} />);
    expect(aligns).toEqual(['center']);
  });
});
