import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ConversationsDeps } from '@/lib/api/conversations';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { pinnedMessagesPath } from '@/lib/api/pinned-messages';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { endToEndRegimeLedger } from '@/lib/end-to-end-regime-ledger';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadConversationManageCatalog } from '@/lib/i18n-conversation-manage-catalog';
import { withAutomaticTranslation } from '@/test-support/automatic-translation';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConversationPinnedSection } from './conversation-pinned-section';

const pinned = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  conversationId: 'c1',
  senderId: 'u-nour',
  sender: { id: 'p-nour', type: 'user', displayName: 'Nour Haddad' },
  content: `Bonjour ${id}`,
  originalLanguage: 'fr',
  messageType: 'text',
  createdAt: '2026-09-20T10:00:00.000Z',
  updatedAt: '2026-09-20T10:00:00.000Z',
  pinnedAt: '2026-09-21T10:00:00.000Z',
  pinnedBy: 'u-nour',
  translations: [],
  attachments: [],
  ...overrides,
});

const reply = (messages: readonly unknown[]): ApiResult<unknown> =>
  ({ ok: true, data: messages, cursorPagination: { hasMore: false, nextCursor: null, limit: 50 } }) as ApiResult<unknown>;

const depsReplying = (result: ApiResult<unknown>): ConversationsDeps => {
  const transport = (async () => ({ ok: false, status: 0, error: '' })) as unknown as HttpTransport;
  transport.request = (async (req: HttpRequest) =>
    `${req.method} ${req.path}` === `GET ${pinnedMessagesPath('c1')}` ? result : { ok: false, status: 404, error: req.path }) as HttpTransport['request'];
  return { source: 'gateway', transport };
};

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadConversationManageCatalog('fr');
});

afterAll(async () => {
  sessionStore.setState({ session: { status: 'anonymous' } });
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  act(() => root?.unmount());
  endToEndRegimeLedger.getState().reset();
  container?.remove();
  container = null;
  root = null;
});

const READER = {
  status: 'authenticated',
  token: 'jwt',
  sessionToken: 's',
  expiresAt: Number.MAX_SAFE_INTEGER,
  user: { id: 'u-moi', username: 'moi', displayName: 'Moi', systemLanguage: 'fr' },
} as unknown as AuthenticatedSession;

const mount = async (deps: ConversationsDeps, onJumpToMessage: (id: string) => void = () => {}) => {
  sessionStore.setState({ session: READER });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root?.render(
      <QueryClientProvider client={client}>
        <ConversationPinnedSection conversationId="c1" deps={deps} onJumpToMessage={onJumpToMessage} />
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const one = (selector: string) => document.querySelector<HTMLElement>(selector);
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];

describe('les messages épinglés vivent dans les détails, comme iOS', () => {
  test('#24341 — une épingle servie sur une ligne chiffrée de bout en bout ne se montre pas ; celle d’une ligne lisible reste', async () => {
    await mount(
      depsReplying(
        reply([
          pinned('m1', { isEncrypted: true, encryptionMode: 'e2ee', content: '[Encrypted]' }),
          pinned('m2', { isEncrypted: true, content: 'Envoie-moi le code' }),
          pinned('m3', { isEncrypted: true, encryptionMode: 'server' }),
        ]),
      ),
    );
    const rows = all('[data-conversation-pinned-row]');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain('Nour Haddad');
    expect(document.body.textContent).not.toContain('code');
  });

  test('#24341 — dans une conversation apprise chiffrée, aucune épingle servie ne se montre, même sur un clair', async () => {
    endToEndRegimeLedger.getState().learnEndToEnd('c1');
    await mount(depsReplying(reply([pinned('m1', { content: 'Envoie-moi le code' })])));
    expect(one('[data-conversation-pinned]')).toBeNull();
    expect(document.body.textContent).not.toContain('code');
  });

  test('aucun épinglé : la section ne se montre pas', async () => {
    await mount(depsReplying(reply([])));
    expect(one('[data-conversation-pinned]')).toBeNull();
  });

  test('deux rangées au plus : l’auteur, l’extrait dans sa langue d’origine, l’épingle à l’accent', async () => {
    await mount(
      depsReplying(
        reply([
          pinned('m1', { content: 'Hello m1', originalLanguage: 'en', translations: [{ targetLanguage: 'fr', translatedContent: 'Traduit m1' }] }),
          pinned('m2'),
          pinned('m3'),
        ]),
      ),
    );
    expect(one('[data-conversation-pinned] h4')?.textContent).toBe('Messages épinglés');
    const rows = all('[data-conversation-pinned-row]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('Nour Haddad');
    expect(rows[0]?.querySelector('[data-pinned-excerpt]')?.textContent).toBe('Hello m1');
    expect(rows[0]?.querySelector('[data-pinned-glyph]')?.getAttribute('style')).toContain('var(--accent)');
    expect(one('[data-conversation-pinned-see-all]')?.textContent).toContain('Voir les 3 messages épinglés');
    /* #21802 : le chevron pointe vers la FIN — à droite en LTR, à gauche en RTL (jamais un quart de tour figé). */
    const chevron = one('[data-conversation-pinned-see-all] svg:last-child');
    expect(chevron?.getAttribute('class') ?? '').toContain('rtl:rotate-90');
    expect(chevron?.getAttribute('style') ?? '').not.toContain('rotate');
  });

  describe('traduction automatique choisie (#26314)', () => {
    withAutomaticTranslation();
    test('l’extrait se lit dans la langue du lecteur', async () => {
      await mount(depsReplying(reply([pinned('m1', { content: 'Hello m1', originalLanguage: 'en', translations: [{ targetLanguage: 'fr', translatedContent: 'Traduit m1' }] })])));
      expect(one('[data-pinned-excerpt]')?.textContent).toBe('Traduit m1');
    });
  });

  test('un message protégé ne livre jamais son texte', async () => {
    await mount(depsReplying(reply([pinned('m1', { isViewOnce: true, content: 'secret' })])));
    const row = one('[data-conversation-pinned-row]');
    expect(row?.textContent).not.toContain('secret');
    expect(row?.querySelector('[data-pinned-excerpt="protected"]')).not.toBeNull();
  });

  test('toucher une rangée amène le fil au message', async () => {
    const jumps: string[] = [];
    await mount(depsReplying(reply([pinned('m1')])), (id) => jumps.push(id));
    act(() => one('[data-conversation-pinned-row]')?.click());
    expect(jumps).toEqual(['m1']);
  });

  test('« Voir les 3 » ouvre la feuille de tous les épinglés ; y toucher un message la ferme et y saute', async () => {
    const jumps: string[] = [];
    await mount(depsReplying(reply([pinned('m1'), pinned('m2'), pinned('m3')])), (id) => jumps.push(id));
    act(() => one('[data-conversation-pinned-see-all]')?.click());
    const rows = all('[data-conversation-pinned-sheet] [data-conversation-pinned-row]');
    expect(rows).toHaveLength(3);
    act(() => rows[2]?.click());
    expect(jumps).toEqual(['m3']);
    expect(one('[data-conversation-pinned-sheet]')).toBeNull();
  });
});
