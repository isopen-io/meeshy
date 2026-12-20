import type { Virtualizer } from '@tanstack/react-virtual';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { Message } from '@/lib/api/types';
import type { Viewer } from '@/lib/api/viewer';
import type { PlacedMessage } from '@/lib/grouping';
import type { ThreadScene } from '@/lib/reading-mode/scene';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadModes } from './thread-modes';

/**
 * #25131 — L'ENTRÉE D'UN MESSAGE ESCORTE SES VOISINES. Monté sur le chemin
 * produit : à l'insertion d'un message en queue, temps réel, les rangées
 * visibles repartent de là où elles étaient peintes (FLIP de `row-settle-flip`,
 * le symétrique de la sortie). Ni au premier rendu, ni à la pagination, ni sous
 * « Réduire les animations ».
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

const ROW = 88;

const messageOf = (id: string, params: { readonly ageMs: number; readonly senderId?: string }): Message =>
  ({
    id,
    conversationId: 'c-entry',
    senderId: params.senderId ?? 'u-amina',
    content: `Message ${id}`,
    originalLanguage: 'fr',
    messageType: 'text',
    messageSource: 'user',
    isEdited: false,
    isViewOnce: false,
    maxViewOnceCount: 1,
    isBlurred: false,
    deliveredCount: 1,
    readCount: 1,
    reactionCount: 0,
    isEncrypted: false,
    createdAt: new Date(Date.now() - params.ageMs),
    updatedAt: new Date(Date.now() - params.ageMs),
    timestamp: new Date(Date.now() - params.ageMs),
    translations: [],
  }) as unknown as Message;

/** Un défileur simulé : sa hauteur suit le nombre de rangées, la liste se peint à `-scrollTop`. */
const scrollerOf = (initial: { readonly count: number; readonly atEnd: boolean }) => {
  const state = { count: initial.count, top: initial.atEnd ? initial.count * ROW - 200 : 0 };
  const element = document.createElement('div');
  Object.defineProperty(element, 'scrollHeight', { get: () => state.count * ROW });
  Object.defineProperty(element, 'clientHeight', { get: () => 200 });
  Object.defineProperty(element, 'scrollTop', { get: () => state.top, set: (value: number) => void (state.top = Math.min(value, state.count * ROW - 200)) });
  return { state, element };
};

const VIEWER = { id: 'u-viewer', username: 'viewer', displayName: 'Vous' } as unknown as Viewer;
const SCENE = { elected: null, noteProgrammaticScroll: () => {} } as unknown as ThreadScene;

const stage = (messages: readonly Message[], sc: ReturnType<typeof scrollerOf>) => {
  sc.state.count = messages.length;
  const placed: readonly PlacedMessage[] = messages.map((message) => ({ message, head: true, tail: true, opensDay: null }));
  const virtualizer = {
    scrollElement: sc.element,
    getTotalSize: () => placed.length * ROW,
    getVirtualItems: () => placed.map((_unused, index) => ({ index, start: index * ROW, end: (index + 1) * ROW, size: ROW, key: index, lane: 0 })),
    measureElement: () => {},
  } as unknown as Virtualizer<HTMLElement, Element>;
  return (
    <ThreadModes
      mode="bubbles"
      viewer={VIEWER}
      placed={placed}
      virtualizer={virtualizer}
      scene={SCENE}
      readerLanguages={['fr']}
      group={false}
      highlightedId={null}
      expiredIds={new Set()}
      jumpToMessage={() => {}}
      typists={[]}
    />
  );
};

const record = (sc: ReturnType<typeof scrollerOf>) => {
  const played: { readonly row: string; readonly from: string; readonly to: string }[] = [];
  const proto = HTMLElement.prototype as unknown as { animate?: unknown; getBoundingClientRect?: unknown };
  const saved = {
    animate: Object.getOwnPropertyDescriptor(proto, 'animate'),
    rect: Object.getOwnPropertyDescriptor(proto, 'getBoundingClientRect'),
  };
  proto.animate = function animate(this: HTMLElement, keyframes: readonly Keyframe[]) {
    played.push({
      row: this.querySelector('[data-row]')?.getAttribute('data-row') ?? '',
      from: String(keyframes[0]?.transform),
      to: String(keyframes[1]?.transform),
    });
    return { cancel: () => {}, playState: 'running' };
  };
  proto.getBoundingClientRect = function rect(this: HTMLElement) {
    const top = this.tagName === 'OL' ? -sc.state.top : 0;
    return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) };
  };
  const restore = () => {
    if (saved.animate === undefined) delete proto.animate;
    else Object.defineProperty(proto, 'animate', saved.animate);
    if (saved.rect !== undefined) Object.defineProperty(proto, 'getBoundingClientRect', saved.rect);
  };
  return { played, restore };
};

const OLD = 3_600_000;
const base = () => [messageOf('m-1', { ageMs: OLD }), messageOf('m-2', { ageMs: OLD }), messageOf('m-3', { ageMs: OLD })];

describe('l’entrée d’un message en queue : les voisines glissent', () => {
  test('un message reçu pousse les rangées visibles, qui repartent de là où elles étaient peintes', async () => {
    const sc = scrollerOf({ count: 3, atEnd: true });
    const recording = record(sc);
    try {
      const host = await mounter.mount(stage(base(), sc));
      await mounter.rerender(host, stage([...base(), messageOf('m-4', { ageMs: 0 })], sc));
      expect(recording.played).toEqual([
        { row: 'm-1', from: `translateY(${0 + ROW}px)`, to: 'translateY(0px)' },
        { row: 'm-2', from: `translateY(${ROW + ROW}px)`, to: `translateY(${ROW}px)` },
        { row: 'm-3', from: `translateY(${2 * ROW + ROW}px)`, to: `translateY(${2 * ROW}px)` },
      ]);
    } finally {
      recording.restore();
    }
  });

  test('mon propre envoi recale le fil et escorte les voisines même depuis un fil remonté', async () => {
    const sc = scrollerOf({ count: 3, atEnd: false });
    const recording = record(sc);
    try {
      const host = await mounter.mount(stage(base(), sc));
      await mounter.rerender(host, stage([...base(), messageOf('m-4', { ageMs: 0, senderId: 'u-viewer' })], sc));
      expect(recording.played.map((p) => p.row)).toEqual(['m-1', 'm-2', 'm-3']);
    } finally {
      recording.restore();
    }
  });

  test('un message reçu pendant que le lecteur relit son historique ne déplace rien (l’ancrage ne suit pas)', async () => {
    const sc = scrollerOf({ count: 3, atEnd: false });
    const recording = record(sc);
    try {
      const host = await mounter.mount(stage(base(), sc));
      await mounter.rerender(host, stage([...base(), messageOf('m-4', { ageMs: 0 })], sc));
      expect(recording.played).toEqual([]);
      expect(sc.state.top).toBe(0);
    } finally {
      recording.restore();
    }
  });

  test('une page plus ancienne préfixée n’anime rien', async () => {
    const sc = scrollerOf({ count: 3, atEnd: true });
    const recording = record(sc);
    try {
      const host = await mounter.mount(stage(base(), sc));
      await mounter.rerender(host, stage([messageOf('m-0', { ageMs: 0 }), ...base()], sc));
      expect(recording.played).toEqual([]);
    } finally {
      recording.restore();
    }
  });

  test('un rattrapage (message vieux de plus de 30 s) n’anime rien', async () => {
    const sc = scrollerOf({ count: 3, atEnd: true });
    const recording = record(sc);
    try {
      const host = await mounter.mount(stage(base(), sc));
      await mounter.rerender(host, stage([...base(), messageOf('m-4', { ageMs: 60_000 })], sc));
      expect(recording.played).toEqual([]);
    } finally {
      recording.restore();
    }
  });

  test('« Réduire les animations » : aucun déplacement animé', async () => {
    const sc = scrollerOf({ count: 3, atEnd: true });
    const recording = record(sc);
    const saved = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as unknown as typeof window.matchMedia;
    try {
      const host = await mounter.mount(stage(base(), sc));
      await mounter.rerender(host, stage([...base(), messageOf('m-4', { ageMs: 0 })], sc));
      expect(recording.played).toEqual([]);
    } finally {
      window.matchMedia = saved;
      recording.restore();
    }
  });
});
