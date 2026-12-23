import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { conversationActiveCallQueryKey } from '@/lib/api/call-sessions';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadCallButton } from './thread-call-button';

/**
 * #25693 — la pastille « appel en cours » de l'EN-TÊTE du fil dit le mot de l'en-tête iOS
 * (`call.header.rejoin`, `ConversationHeaderCallButton.swift`), servi par `callJoin.action`.
 * Le mot de la LIGNE DE LISTE (`call.list.enter`) ne la gagne pas : iOS en tient deux.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/c/c-equipe' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  sessionStore.setState({ session: { status: 'anonymous' } });
  appQueryClient.clear();
});

const ACCOUNT = {
  status: 'authenticated',
  token: 'jwt',
  sessionToken: 's',
  expiresAt: Number.MAX_SAFE_INTEGER,
  user: { id: 'u-moi', username: 'moi', displayName: 'Moi' },
} as unknown as AuthenticatedSession;

describe('la pastille de l’en-tête d’un appel en cours (#25693)', () => {
  test('dit le mot de l’en-tête, pas celui de la ligne de liste', async () => {
    sessionStore.setState({ session: ACCOUNT });
    appQueryClient.setQueryData(conversationActiveCallQueryKey('c-equipe'), { callId: 'call-1', media: 'audio' });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root?.render(<ThreadCallButton conversationId="c-equipe" title="Équipe" avatar={null} group />));
    const catalog = await loadInterfaceCatalog('fr');
    const pill = container.querySelector('[data-thread-call="join"]');
    expect(pill?.textContent).toBe(catalog['callJoin.action']);
    expect(pill?.textContent).not.toBe(catalog['call.list.enter']);
  });
});
