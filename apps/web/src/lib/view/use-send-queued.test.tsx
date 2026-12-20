import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMessagePiecesCatalog } from '@/lib/i18n-message-pieces-catalog';
import { localMessageOf } from '@/lib/send/local-message';
import { isQueuedOffline, outboxStore } from '@/lib/send/outbox-store';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { checkStatusOf } from './message';
import { resolveSyncPill } from './sync-pill';
import { useSend } from './use-send';

/**
 * #25131 — HORS LIGNE, UN ENVOI SE DIT « EN FILE », PAS « ÉCHEC ». L'entrée
 * d'outbox reste `failed` sans erreur (c'est le marqueur que la file durable
 * rejoue seule à la reconnexion, `outbox-durability.ts`) ; l'interface, elle,
 * la lit « en attente » : coche sablier, aucune bande « Non envoyé », aucune
 * annonce d'échec, pastille de synchronisation non rouge.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadMessagePiecesCatalog('fr')]);
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let root: Root;
const fileAvant = outboxStore.getState();
afterAll(() => outboxStore.setState(fileAvant));
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

const messageOf = (conversationId: string, clientMessageId: string) =>
  localMessageOf({ clientMessageId, conversationId, viewerId: 'u-viewer', content: 'salut', originalLanguage: 'fr', now: new Date(0) });

function mount(conversationId: string) {
  const announced: string[] = [];
  let latest!: ReturnType<typeof useSend>;
  function Harness() {
    latest = useSend({ conversationId, viewerId: 'u-viewer', announce: (text) => announced.push(text) });
    return null;
  }
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<Harness />));
  return { api: () => latest, announced };
}

describe('un envoi posé hors ligne', () => {
  test('est lu « en attente » : sablier, jamais « échec »', () => {
    outboxStore.getState().enqueue('c-q1', { message: messageOf('c-q1', 'cid_q1'), delivery: 'failed', attempts: 0, startedAt: 0 });
    const { api } = mount('c-q1');
    expect(api().deliveryOf('cid_q1')).toBe('pending');
    expect(checkStatusOf(api().pending[0]!, api().deliveryOf('cid_q1'))).toBe('pending');
    act(() => outboxStore.getState().discard('c-q1', 'cid_q1'));
  });

  test('ne s’annonce pas comme un échec', () => {
    const { api, announced } = mount('c-q2');
    act(() => outboxStore.getState().enqueue('c-q2', { message: messageOf('c-q2', 'cid_q2'), delivery: 'failed', attempts: 0, startedAt: 0 }));
    expect(api().pending).toHaveLength(1);
    expect(announced).toEqual([]);
    act(() => outboxStore.getState().discard('c-q2', 'cid_q2'));
  });

  test('un VRAI échec (erreur portée par l’entrée) reste « failed »', () => {
    outboxStore.getState().enqueue('c-q3', { message: messageOf('c-q3', 'cid_q3'), delivery: 'pending', attempts: 1, startedAt: 0 });
    outboxStore.getState().markFailed('c-q3', 'cid_q3', { ok: false, status: 403, error: 'refusé' });
    const { api } = mount('c-q3');
    expect(api().deliveryOf('cid_q3')).toBe('failed');
    act(() => outboxStore.getState().discard('c-q3', 'cid_q3'));
  });

  test('isQueuedOffline : failed, jamais tenté, sans erreur', () => {
    const entry = { message: messageOf('c', 'x'), delivery: 'failed' as const, attempts: 0, startedAt: 0 };
    expect(isQueuedOffline(entry)).toBe(true);
    expect(isQueuedOffline({ ...entry, attempts: 1 })).toBe(false);
    expect(isQueuedOffline({ ...entry, delivery: 'pending' })).toBe(false);
    expect(isQueuedOffline({ ...entry, lastError: { ok: false, status: 0, error: 'x' } })).toBe(false);
  });

  test('la pastille de synchronisation ne vire pas au rouge : elle dit « hors ligne », puis « synchronise » au retour du réseau', () => {
    const entry = { message: messageOf('c', 'x'), delivery: 'failed' as const, attempts: 0, startedAt: 0 };
    expect(resolveSyncPill({ entries: [entry], online: false, now: 1 }).kind).toBe('offline');
    expect(resolveSyncPill({ entries: [entry], online: true, now: 1 }).kind).toBe('syncing');
  });
});
