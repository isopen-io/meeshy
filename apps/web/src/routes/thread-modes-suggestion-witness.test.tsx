import type { Virtualizer } from '@tanstack/react-virtual';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { Message } from '@/lib/api/types';
import type { Viewer } from '@/lib/api/viewer';
import type { ThreadScene } from '@/lib/reading-mode/scene';
import { forgetShownProtected, shownProtectedAt } from '@/lib/suggested-replies/shown-protected';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadModes } from './thread-modes';

/**
 * LE TÉMOIN DES RÉPONSES SUGGÉRÉES SE NOURRIT DU FIL (#22910) — un flou n'entre dans
 * leur contexte que révélé par ce lecteur. La révélation vit dans `ProtectedContent`
 * et remonte par le canal de phase jusqu'au fil, qui la publie : ce témoin la mesure
 * sur le chemin produit, sans horloge simulée.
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
afterEach(() => {
  mounter.unmountAll();
  forgetShownProtected();
});

const blurred = {
  id: 'm-voile',
  conversationId: 'c-protection',
  senderId: 'u-bruno',
  content: 'On se retrouve devant le cinéma',
  originalLanguage: 'fr',
  messageType: 'text',
  messageSource: 'user',
  isEdited: false,
  isViewOnce: false,
  viewOnceCount: 0,
  isBlurred: true,
  deliveredCount: 1,
  readCount: 1,
  reactionCount: 0,
  isEncrypted: false,
  createdAt: new Date('2026-09-08T09:02:00.000Z'),
  timestamp: new Date('2026-09-08T09:02:00.000Z'),
  translations: [],
} as unknown as Message;

const virtualizer = {
  getTotalSize: () => 88,
  getVirtualItems: () => [{ index: 0, start: 0, end: 88, size: 88, key: 0, lane: 0 }],
  measureElement: () => {},
} as unknown as Virtualizer<HTMLElement, Element>;

describe('le fil publie ce que le lecteur a révélé', () => {
  test('un flou au repos n’est pas un témoin ; révélé, il l’est', async () => {
    const host = await mounter.mount(
      <ThreadModes
        mode="bubbles"
        viewer={{ id: 'u-viewer', username: 'viewer', displayName: 'Vous' } as unknown as Viewer}
        placed={[{ message: blurred, head: true, tail: true, opensDay: null }]}
        virtualizer={virtualizer}
        scene={{ elected: null, noteProgrammaticScroll: () => {} } as unknown as ThreadScene}
        readerLanguages={['fr']}
        group={false}
        highlightedId={null}
        expiredIds={new Set()}
        jumpToMessage={() => {}}
        typists={[]}
      />,
    );
    expect(shownProtectedAt(Date.now()).has('m-voile')).toBe(false);

    await mounter.click(host.querySelector('button[data-protected="hidden"]'));

    expect(host.querySelector('[data-protected="revealed"]')).not.toBe(null);
    expect(shownProtectedAt(Date.now()).has('m-voile')).toBe(true);
  });
});
