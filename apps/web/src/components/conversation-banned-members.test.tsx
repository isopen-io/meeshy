import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { PaginationMeta } from '@meeshy/shared/types/api-responses';

import { CONVERSATIONS_QUERY_KEY, type ConversationsDeps } from '@/lib/api/conversations';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import type { Conversation, Participant } from '@/lib/api/types';
import { loadConversationManageCatalog } from '@/lib/i18n-conversation-manage-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadRowMenuCatalog } from '@/lib/i18n-row-menu-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConversationDetailsSheet } from './conversation-details-sheet';
import { isolateSessionStore } from '@/test-support/session-isolation';

isolateSessionStore();

/**
 * **LE WEB LÈVE UN BANNISSEMENT, ET DIT POURQUOI L'APPARTENANCE N'EST PAS RENDUE**
 * (#23697) — vu À TRAVERS la feuille de détails montée : le modérateur retrouve
 * les bannis, lève, et lit la cause traduite, le délai et la conversation à
 * ouvrir ; un simple membre ne voit ni la section ni la route.
 */

const participant = (id: string, name: string, role = 'member'): Participant =>
  ({
    id: `p-${id}`,
    conversationId: 'c-groupe',
    userId: `u-${id}`,
    type: 'user',
    displayName: name,
    role,
    language: 'fr',
    isActive: true,
    isOnline: false,
    joinedAt: new Date('2026-01-01'),
    user: { id: `u-${id}`, username: id, displayName: name },
  }) as Participant;

const conversation = (overrides: Partial<Conversation> = {}): Conversation =>
  ({
    id: 'c-groupe',
    type: 'group',
    title: 'Équipe Lyon',
    description: 'On prépare le lancement',
    status: 'active',
    visibility: 'private',
    isActive: true,
    memberCount: 3,
    currentUserRole: 'admin',
    defaultWriteRole: 'everyone',
    isAnnouncementChannel: false,
    slowModeSeconds: 0,
    autoTranslateEnabled: true,
    participants: [participant('moi', 'Moi Même', 'admin'), participant('ali', 'Ali Ben'), participant('nour', 'Nour Haddad', 'moderator')],
    createdAt: new Date('2026-01-15'),
    updatedAt: new Date('2026-01-15'),
    unreadCount: 0,
    ...overrides,
  }) as Conversation;

const wire = (p: Participant) => ({
  id: p.id,
  userId: p.userId,
  type: 'user',
  username: p.user?.username,
  displayName: p.displayName,
  avatar: null,
  conversationRole: p.role,
});

const MEMBERS = 'GET /api/v1/conversations/c-groupe/participants?limit=50';
const pagination = (count: number): PaginationMeta => Object.assign({ total: count, offset: 0, limit: 50, hasMore: false }, { nextCursor: null, totalCount: count });

type Reply = ApiResult<unknown> | 'pending' | readonly ApiResult<unknown>[];

const transportOf = (replies: Readonly<Record<string, Reply>>) => {
  const calls: HttpRequest[] = [];
  const request = async (req: HttpRequest): Promise<ApiResult<unknown>> => {
    const key = `${req.method} ${req.path}`;
    const seen = calls.filter((call) => `${call.method} ${call.path}` === key).length;
    calls.push(req);
    const reply = replies[key];
    if (reply === 'pending') return new Promise(() => {});
    if (Array.isArray(reply)) return reply[Math.min(seen, reply.length - 1)] ?? { ok: true, data: {} };
    return (reply as ApiResult<unknown> | undefined) ?? { ok: true, data: {} };
  };
  const transport = Object.assign((req: HttpRequest) => request(req), { request }) as unknown as HttpTransport;
  const deps: ConversationsDeps = { source: 'gateway', transport };
  return { deps, calls: () => calls };
};

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadConversationManageCatalog('fr'), loadRowMenuCatalog('fr')]);
});
afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });

const mount = async (
  c: Conversation,
  replies: Readonly<Record<string, Reply>> = {},
  focus?: 'invite' | 'members',
) => {
  const { deps, calls } = transportOf({ [MEMBERS]: { ok: true, data: c.participants.map(wire), pagination: pagination(c.participants.length) }, ...replies });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(CONVERSATIONS_QUERY_KEY, { pages: [{ conversations: [c] }], pageParams: [undefined] });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <QueryClientProvider client={client}>
        <ConversationDetailsSheet conversation={c} title={c.title ?? ''} accent="#6366f1" viewerId="u-moi" deps={deps} origin="https://meeshy.me" onClose={() => {}} {...(focus === undefined ? {} : { focus })} />
      </QueryClientProvider>,
    );
  });
  await settle();
  return { calls, client };
};

const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const click = (selector: string) => act(() => $(selector)?.click());
const writes = (calls: () => HttpRequest[]) => calls().filter((call) => call.method !== 'GET');

const BANNED = 'GET /api/v1/conversations/c-groupe/participants/banned';
const UNBAN_BOB = 'PATCH /api/v1/conversations/c-groupe/participants/p-bob/unban';
const bannedWire = (id: string, name: string, canLift = true) => ({
  participantId: `p-${id}`,
  userId: `u-${id}`,
  username: id,
  displayName: name,
  avatar: null,
  role: 'member',
  bannedAt: '2026-12-01T10:00:00.000Z',
  canLift,
});
const statusText = () => $('[data-banned-status]')?.textContent ?? '';

describe('les bannis dans la fiche (#23697)', () => {
  test('un simple membre ne voit pas la section, et la route des bannis n’est pas appelée', async () => {
    const { calls } = await mount(conversation({ currentUserRole: 'member' }), { [BANNED]: { ok: true, data: [bannedWire('bob', 'Bob')] } });
    expect($('[data-conversation-banned-members]')).toBeNull();
    expect(calls().some((call) => call.path.endsWith('/participants/banned'))).toBe(false);
  });

  test('aucun banni : aucune section', async () => {
    await mount(conversation(), { [BANNED]: { ok: true, data: [] } });
    expect($('[data-conversation-banned-members]')).toBeNull();
  });

  test('un banni de rang supérieur est listé sans bouton de levée', async () => {
    await mount(conversation(), { [BANNED]: { ok: true, data: [bannedWire('bob', 'Bob'), bannedWire('zoe', 'Zoé', false)] } });
    expect($('[data-banned-member="p-zoe"]')).not.toBeNull();
    expect($('[data-banned-lift="p-zoe"]')).toBeNull();
    expect($('[data-banned-lift="p-bob"]')?.getAttribute('aria-label')).toBe('Lever le bannissement de Bob');
  });

  test('lever rend la personne : elle quitte la liste et la levée se dit', async () => {
    const { calls } = await mount(conversation(), {
      [BANNED]: [
        { ok: true, data: [bannedWire('bob', 'Bob'), bannedWire('ann', 'Ann')] },
        { ok: true, data: [bannedWire('ann', 'Ann')] },
      ],
      [UNBAN_BOB]: { ok: true, data: { participantId: 'p-bob', userId: 'u-bob', membershipRestored: true } },
    });
    click('[data-banned-lift="p-bob"]');
    await settle();
    expect(writes(calls).map((call) => `${call.method} ${call.path}`)).toEqual([UNBAN_BOB]);
    expect($('[data-banned-member="p-bob"]')).toBeNull();
    expect(statusText()).toBe('Bannissement levé');
  });

  test('une appartenance retenue dit sa cause traduite, son délai et ouvre la conversation nommée', async () => {
    await mount(conversation(), {
      [BANNED]: { ok: true, data: [bannedWire('bob', 'Bob')] },
      [UNBAN_BOB]: {
        ok: true,
        data: {
          membershipRestored: false,
          membershipWithheld: { code: 'COMMUNITY_ADDITION_BUDGET_EXCEEDED', message: 'served', existingConversationId: 'c-autre', retryAfter: 600 },
        },
      },
    });
    click('[data-banned-lift="p-bob"]');
    await settle();
    expect($('[data-banned-withheld]')?.getAttribute('data-banned-withheld')).toBe('COMMUNITY_ADDITION_BUDGET_EXCEEDED');
    expect(statusText()).toContain('Bannissement levé, sans retour dans la conversation');
    expect(statusText()).toContain('Trop d’ajouts récents dans la communauté');
    expect(statusText()).toContain('Réessayez dans 10 minutes.');
    expect($('[data-banned-open-conversation]')?.getAttribute('href')).toContain('c-autre');
  });

  test('un code que ce client ne connaît pas affiche la phrase servie', async () => {
    await mount(conversation(), {
      [BANNED]: { ok: true, data: [bannedWire('bob', 'Bob')] },
      [UNBAN_BOB]: { ok: true, data: { membershipRestored: false, membershipWithheld: { code: 'A_FUTURE_CAUSE', message: 'Une cause nouvelle.' } } },
    });
    click('[data-banned-lift="p-bob"]');
    await settle();
    expect(statusText()).toContain('Une cause nouvelle.');
    expect($('[data-banned-open-conversation]')).toBeNull();
  });

  test('un refus remet la personne dans la liste et le dit', async () => {
    await mount(conversation(), {
      [BANNED]: { ok: true, data: [bannedWire('bob', 'Bob')] },
      [UNBAN_BOB]: { ok: false, status: 403, error: 'non' },
    });
    click('[data-banned-lift="p-bob"]');
    await settle();
    expect($('[data-banned-member="p-bob"]')).not.toBeNull();
    expect(statusText()).toBe('Ce geste a été refusé.');
  });
});
