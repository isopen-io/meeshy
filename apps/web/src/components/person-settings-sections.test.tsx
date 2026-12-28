import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';

import { httpTransport } from '@/lib/api/client';
import type { ConversationsDeps } from '@/lib/api/conversations';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { decodeRelationLink, RELATION_LINKS_QUERY_KEY } from '@/lib/api/relations';
import { realtimeHolds } from '@/lib/api/return-rereads';
import { sessionStore } from '@/lib/api/session';
import type { Conversation } from '@/lib/api/types';
import { personSettingsDeps, personSettingsDepsOf } from '@/lib/relations/person-settings-reads';
import { ProfileRelationRows } from '@/routes/user-profile-relation-rows';
import { ProfileNewsNotifyRow } from '@/routes/user-profile-news-notify';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { PERSON_BLOCKS, PERSON_SETTINGS, personBlockAt, personSettingsAnswer, SANG } from '@/test-support/relation-person-settings-answer';

import { ConversationDetailsSheet } from './conversation-details-sheet';

/* La page précharge ses rangées avant qu'on ouvre leur face (#25254) : elles sont là, comme dans l'app. */
import '@/components/battery-panel';
import '@/components/blood-distance-panel';
import '@/components/call-availability-panel';
import '@/components/fall-panel';
import '@/components/inactivity-panel';
import '@/components/local-time-panel';
import '@/components/motion-panel';
import '@/components/phone-call-panel';
import '@/components/phone-reachability-panel';
import '@/components/sleep-panel';
import '@/components/steps-panel';
import '@/components/unwell-panel';
import '@/routes/user-profile-bring';
import '@/routes/user-profile-circle';
import '@/routes/user-profile-send-content';
import '@/routes/user-profile-share-location';
import '@/routes/user-profile-talkie';
import '@/routes/user-profile-together';

/**
 * **OUVRIR LA FICHE D'UN SANG** (#26646) — son profil et les détails de sa conversation montent chacun leurs panneaux
 * depuis leurs chunks ; les réglages que je pose pour elle, eux, arrivent en une réponse.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, settle, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  /* La connexion du temps réel se prouve AVANT d'ouvrir la fiche : son rattrapage relit ces réglages, il n'est pas compté ici. */
  await import('@/lib/api/realtime');
  for (let turn = 0; turn < 100 && !realtimeHolds(appQueryClient); turn += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  /* Une première ouverture à blanc : `lazy()` suspend une fois, même un module déjà là. */
  await openProfile({ deps: gateway(current).deps });
  await appears('steps');
  unmountAll();
  appQueryClient.clear();
});
afterAll(async () => {
  sessionStore.getState().clearSession();
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  unmountAll();
  appQueryClient.clear();
});

type Answer = ApiResult<unknown>;
const ok = (data: unknown): Answer => ({ ok: true, data });
/** Mon lien, tel que `GET /relations` l'a servi : la fiche l'a déjà en cache quand elle s'ouvre. */
const LINK = { userId: SANG, effectiveLevel: 'BLOOD', grantedByMe: 'BLOOD', since: null, progress: { activeWeeks: 0, needed: null, missing: [] }, eligibleFor: null };
const REFUSED: Answer = { ok: false, status: 404, error: 'Introuvable' };

const isPersonSettings = (path: string): boolean => new RegExp(`/relations/${SANG}/(?:[a-z-]+/)?settings(?:\\?|$)`, 'u').test(path);

function gateway(settingsAt: (path: string, write: HttpRequest['body']) => Answer | Promise<Answer>) {
  const asked: string[] = [];
  const transport = {
    request: async ({ method, path, body }: HttpRequest) => {
      if (isPersonSettings(path)) {
        asked.push(`${method} ${path.replace('/api/v1/relations/', '').replace(SANG, 'sang')}`);
        return settingsAt(path, body);
      }
      if (path === '/api/v1/relations') return ok([LINK]);
      return path.includes('/me/') ? ok({ sharingEnabled: true, currentVersion: 'v1', consentVersion: 'v1', consentedAt: '2026-10-01T00:00:00.000Z' }) : REFUSED;
    },
  } as unknown as HttpTransport;
  const deps: ConversationsDeps = { source: 'gateway', transport };
  appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [decodeRelationLink(LINK)]);
  return { asked, deps };
}

const unit = (path: string): Answer => ok(path.endsWith(`${SANG}/settings`) ? PERSON_SETTINGS : personBlockAt(path));
const current = (path: string): Answer => (path.includes('?include=') ? ok(personSettingsAnswer(path)) : unit(path));

const conversation = {
  id: 'c-sang',
  type: 'direct',
  status: 'active',
  visibility: 'private',
  isActive: true,
  memberCount: 2,
  participants: [SANG, 'u-moi'].map((id) => ({ id: `p-${id}`, conversationId: 'c-sang', userId: id, type: 'user', displayName: id, role: 'member', language: 'fr', isActive: true, isOnline: false, joinedAt: new Date('2026-01-01'), user: { id, username: id, displayName: id } })),
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  unreadCount: 0,
} as unknown as Conversation;

const openConversation = (deps: ConversationsDeps) => {
  sessionStore.getState().establish({ user: { id: 'u-moi', username: 'moi', displayName: 'Moi' }, token: 't', sessionToken: 's', expiresIn: 3600 });
  return mount(
    <QueryClientProvider client={appQueryClient}>
      <ConversationDetailsSheet conversation={conversation} title="Awa" accent="#6366f1" viewerId="u-moi" deps={deps} origin="https://meeshy.me" onClose={() => {}} />
    </QueryClientProvider>,
  );
};

/** Sans dépendances, les rangées prennent les leurs : ce que fait la page. */
const openProfile = (reads: { readonly deps?: typeof personSettingsDeps }) =>
  mount(
    <QueryClientProvider client={appQueryClient}>
      <ProfileRelationRows language="fr" person={{ id: SANG, username: 'awa', displayName: 'Awa', avatar: null }} relation={{ kind: 'friend' }} viewerId="u-moi" items={null} announce={() => {}} {...reads} />
      <ProfileNewsNotifyRow language="fr" userId={SANG} onNotice={() => {}} {...reads} />
    </QueryClientProvider>,
  );

const newsSwitch = (): string | null => document.querySelector('[data-profile-card-news]')?.getAttribute('aria-checked') ?? null;
const switchOf = (marker: string): string | null => document.querySelector(`[data-${marker}-share]`)?.getAttribute('aria-checked') ?? null;
const appears = async (marker: string): Promise<void> => {
  for (let turn = 0; turn < 200 && switchOf(marker) === null; turn += 1) {
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  if (switchOf(marker) === null) throw new Error(`interrupteur jamais montré : ${marker}`);
};

const SWITCHES = ['fall', 'unwell', 'inactivity', 'call-availability', 'phone-call', 'sleep', 'motion', 'steps', 'phone-reachability', 'battery'] as const;
const EVERY_SWITCH = [...SWITCHES.map((marker) => `[data-${marker}-share]`), '[data-profile-card-news]'];
const WHOLE_PROFILE = 'GET sang/settings?include=activity,battery,call-availability,fall,inactivity,motion,phone-call,phone-reachability,sleep,unwell';

const flipped = (one: string | null): string => (one === 'true' ? 'false' : 'true');

/** Mes réglages tels qu'un autre de mes appareils vient de les changer : tous basculés. */
const changedBlocks = Object.fromEntries(Object.entries(PERSON_BLOCKS).map(([name, block]) => [name, { ...block, shared: !block.shared }])) as typeof PERSON_BLOCKS;
const changed = (path: string): Answer => {
  const block = path.includes('?include=') ? null : personBlockAt(path);
  return ok(block === null ? { ...personSettingsAnswer(path, changedBlocks), newsNotify: false } : { ...block, shared: !block.shared });
};

/** La fiche ouverte, une relecture partie que la passerelle ne rend qu'après mes gestes : ils la croisent tous. */
async function toggledWhileRereading({
  write,
  changedElsewhere = false,
}: {
  readonly write: (path: string, body: HttpRequest['body']) => Answer;
  readonly changedElsewhere?: boolean;
}) {
  let release = (): void => undefined;
  const late = new Promise<void>((resolve) => {
    release = resolve;
  });
  let slow = false;
  const { asked, deps } = gateway(async (path, body) => {
    if (body !== undefined) return write(path, body);
    if (!slow) return current(path);
    const served = changedElsewhere ? changed(path) : current(path);
    await late;
    return served;
  });
  await openProfile({ deps: personSettingsDepsOf(deps) });
  await appears('steps');
  await appears('battery');
  const before = SWITCHES.map(switchOf);
  expect(before).not.toContain(null);

  slow = true;
  void appQueryClient.invalidateQueries({ predicate: ({ queryKey }) => queryKey.includes(SANG) && queryKey.some((part) => String(part).endsWith('settings')) });
  for (let turn = 0; turn < 200 && asked.length < 2; turn += 1) {
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  expect(asked).toEqual([WHOLE_PROFILE, WHOLE_PROFILE]);
  for (const marker of EVERY_SWITCH) await act(async () => document.querySelector<HTMLButtonElement>(marker)?.click());
  await settle();
  release();
  for (let turn = 0; turn < 10; turn += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  return { asked, before };
}

describe('la fiche d’un Sang', () => {
  test('son profil : une lecture de mes réglages pour elle, pas onze', async () => {
    const { asked, deps } = gateway(current);
    await openProfile({ deps: personSettingsDepsOf(deps) });
    await appears('steps');
    await appears('battery');
    expect(asked).toEqual([WHOLE_PROFILE]);
    expect(newsSwitch()).toBe('true');
    expect([switchOf('fall'), switchOf('sleep'), switchOf('motion'), switchOf('phone-call')]).toEqual(['true', 'false', 'false', 'true']);
  });

  test('telle que la page la monte, sans rien lui passer : la même lecture', async () => {
    const { asked, deps } = gateway(current);
    const { source } = personSettingsDeps;
    const { request } = httpTransport;
    Object.assign(httpTransport, { request: deps.transport.request });
    Object.assign(personSettingsDeps, { source: 'gateway' });
    try {
      await openProfile({});
      await appears('steps');
      await appears('battery');
      expect(asked).toEqual([WHOLE_PROFILE]);
      expect(newsSwitch()).toBe('true');
    } finally {
      unmountAll();
      Object.assign(personSettingsDeps, { source });
      Object.assign(httpTransport, { request });
    }
  });

  test('les détails de sa conversation : une lecture, pas neuf', async () => {
    const { asked, deps } = gateway(current);
    await openConversation(deps);
    await appears('steps');
    expect(asked).toEqual(['GET sang/settings?include=activity,battery,call-availability,fall,inactivity,motion,phone-call,sleep,unwell']);
    expect([switchOf('fall'), switchOf('sleep')]).toEqual(['true', 'false']);
  });

  test('un partage que la passerelle n’a pas pu lire ne se montre pas « éteint » : il ne se montre pas', async () => {
    const { fall: _absent, ...served } = PERSON_BLOCKS;
    const { asked, deps } = gateway((path) => (path.includes('?include=') ? ok(personSettingsAnswer(path, served)) : path.includes('/fall/') ? REFUSED : unit(path)));
    await openConversation(deps);
    await appears('steps');
    await settle();
    expect(asked.slice(1)).toEqual(['GET sang/fall/settings']);
    expect(switchOf('fall')).toBeNull();
    expect(switchOf('unwell')).toBe('true');
  });

  test('devant une passerelle plus ancienne, les mêmes interrupteurs, dans le même état', async () => {
    const { asked, deps } = gateway((path) => (path.includes('?include=') ? ok(PERSON_SETTINGS) : unit(path)));
    await openConversation(deps);
    await appears('steps');
    expect(asked).toHaveLength(10);
    expect([switchOf('fall'), switchOf('sleep'), switchOf('motion')]).toEqual(['true', 'false', 'false']);
  });

  test('basculés pendant une relecture encore en vol, ils gardent tous ce que je viens de choisir', async () => {
    const { asked, before } = await toggledWhileRereading({
      write: (path, body) => ok({ ...(path.endsWith(`${SANG}/settings`) ? PERSON_SETTINGS : personBlockAt(path)), ...(body as object) }),
    });
    expect(asked.filter((one) => one.startsWith('PUT'))).toHaveLength(EVERY_SWITCH.length);
    expect(SWITCHES.map(switchOf)).toEqual(before.map(flipped));
    expect(newsSwitch()).toBe('false');
  });

  test('refusés pendant une relecture encore en vol, ils disent ce que la passerelle tient, pas ce que le cache croyait', async () => {
    const { before } = await toggledWhileRereading({
      write: () => ({ ok: false, status: 500, error: 'Erreur interne' }),
      changedElsewhere: true,
    });
    expect(SWITCHES.map(switchOf)).toEqual(before.map(flipped));
    expect(newsSwitch()).toBe('false');
  });
});
