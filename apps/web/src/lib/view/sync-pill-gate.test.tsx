import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { typingStore } from '@/lib/api/typing-store';
import { localMessageOf } from '@/lib/send/local-message';
import { outboxStore } from '@/lib/send/outbox-store';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useSyncPillArmed } from './sync-pill-gate';

/**
 * Le portillon vit dans l'entrée, donc avant le premier pixel (#6080). Il lit
 * des booléens ; la file d'envoi et le magasin de frappe, chargés plus tard,
 * les tiennent (#26657 : le socle n'avait plus la place de les porter).
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const typingBefore = typingStore.getState();
const outboxBefore = outboxStore.getState();
let root: Root;
let host: HTMLDivElement;

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  typingStore.setState({ byConversation: {} });
  outboxStore.setState({ entries: {} });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
afterAll(async () => {
  typingStore.setState(typingBefore, true);
  outboxStore.setState(outboxBefore, true);
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const Gate = () => <output>{useSyncPillArmed() ? 'armée' : 'repos'}</output>;
function mounted(): () => string | null {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<Gate />));
  return () => host.textContent;
}

describe('ce qui arme la pastille', () => {
  test('quelqu’un écrit, puis s’arrête', () => {
    const shown = mounted();
    expect(shown()).toBe('repos');
    act(() => typingStore.getState().start('c1', { userId: 'u1', displayName: 'Ama' }, Date.now()));
    expect(shown()).toBe('armée');
    act(() => typingStore.getState().stop('c1', 'u1'));
    expect(shown()).toBe('repos');
  });

  test('un envoi en file, y compris posé avant que la coquille ne se rende', () => {
    const message = localMessageOf({ clientMessageId: 'm1', conversationId: 'c1', viewerId: 'u-moi', content: 'Bonjour', originalLanguage: 'fr', now: new Date(0) });
    outboxStore.getState().enqueue('c1', { message, delivery: 'pending', attempts: 0, startedAt: Date.now() });
    const shown = mounted();
    expect(shown()).toBe('armée');
    act(() => outboxStore.getState().discard('c1', 'm1'));
    expect(shown()).toBe('repos');
  });
});

test('l’entrée ne paie ni la file d’envoi ni le magasin de frappe', async () => {
  const source = await import('node:fs').then((fs) => fs.readFileSync(new URL('./sync-pill-gate.ts', import.meta.url), 'utf8'));
  expect(source.match(/^import .*(typing-store|outbox-store).*$/gm)).toBeNull();
});
