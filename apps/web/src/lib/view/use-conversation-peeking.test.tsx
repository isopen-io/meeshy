import { act, useState, type ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { PEEKING_CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/peeking-event-names';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { bindConversationPeeking, createPeekingStore } from '@/lib/api/conversation-peeking';
import { bindConversationViewing, createViewingStore } from '@/lib/api/conversation-viewing';
import { noteConversationEngaged } from '@/lib/api/peek-engagement';
import type { SocketClient } from '@/lib/net/socket';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useThreadPresence } from './use-conversation-peeking';
import { useConversationViewingSuspension } from './use-conversation-viewing';

/**
 * L'APERÇU N'EST PAS LA CONVERSATION OUVERTE (#26258) — épier annonce
 * `peeking:*`, ouvrir annonce `viewing:*`, jamais les deux ; répondre depuis
 * l'aperçu passe de l'un à l'autre ; un appel plein écran retire les deux.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
let sent: readonly string[] = [];
let unbind: () => void = () => undefined;

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  const socket: SocketClient = {
    connected: true,
    connect: () => undefined,
    disconnect: () => undefined,
    on: () => undefined,
    off: () => undefined,
    emit: (event) => {
      sent = [...sent, event];
    },
  };
  const visibility = { visibilityState: () => 'visible' as const, onChange: () => () => undefined };
  const viewing = createViewingStore();
  const viewerId = () => 'u-viewer';
  const unview = bindConversationViewing({ socket, visibility, store: viewing, viewerId });
  const unpeek = bindConversationPeeking({ socket, visibility, store: createPeekingStore(), viewing, viewerId });
  unbind = () => {
    unview();
    unpeek();
  };
  sent = [];
});
afterEach(() => {
  mounter.unmountAll();
  unbind();
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const { PEEKING_START, PEEKING_STOP } = PEEKING_CLIENT_EVENTS;
const { VIEWING_START, VIEWING_STOP } = CLIENT_EVENTS;

function Thread({ preview, suspended = false }: { readonly preview: boolean; readonly suspended?: boolean }): ReactElement {
  const peeking = useThreadPresence({ conversationId: 'c-1', preview });
  useConversationViewingSuspension(suspended);
  return <output>{String(peeking)}</output>;
}

describe('ce que le fil annonce', () => {
  test('en aperçu : épié, jamais « dans la conversation » ; fermé, l’épiage prend fin', async () => {
    const host = await mounter.mount(<Thread preview />);
    expect(host.textContent).toBe('true');
    mounter.unmountAll();
    expect(sent).toEqual([PEEKING_START, PEEKING_STOP]);
  });

  test('ouvert : « dans la conversation », jamais épié', async () => {
    const host = await mounter.mount(<Thread preview={false} />);
    expect(host.textContent).toBe('false');
    mounter.unmountAll();
    expect(sent).toEqual([VIEWING_START, VIEWING_STOP]);
  });

  test('répondre depuis l’aperçu met fin à l’épiage et entre dans la conversation ; agir ailleurs, non', async () => {
    const host = await mounter.mount(<Thread preview />);
    act(() => noteConversationEngaged('c-2'));
    expect(host.textContent).toBe('true');
    act(() => noteConversationEngaged('c-1'));
    expect(host.textContent).toBe('false');
    expect(sent.filter((event) => event !== PEEKING_STOP)).toEqual([PEEKING_START, VIEWING_START]);
    expect(sent).toContain(PEEKING_STOP);
  });

  test('un appel plein écran retire l’épiage ; réduit, il le rend', async () => {
    let lift: () => void = () => undefined;
    function Call() {
      const [covered, setCovered] = useState(true);
      lift = () => setCovered(false);
      return <Thread preview suspended={covered} />;
    }
    await mounter.mount(<Call />);
    expect(sent.at(-1)).not.toBe(PEEKING_START);
    act(() => lift());
    expect(sent.at(-1)).toBe(PEEKING_START);
  });
});
