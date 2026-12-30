import { describe, expect, test } from 'bun:test';

import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import { publicContactAccountSchema } from '@meeshy/shared/types/contact-card';

import { decodeCallSession } from '@/lib/api/call-sessions';
import { decodeCallRecord } from '@/lib/api/calls';
import { decodeInCommon } from '@/lib/api/in-common';
import { decodeShareLinkArrivalsPage } from '@/lib/api/link-arrivals';
import { createAccountVault } from '@/lib/api/accounts';
import { fetchMessageReceiptsPeople } from '@/lib/api/receipts';
import { fetchStoryViewers } from '@/lib/api/publication-viewers';
import { parseReactorGroups } from '@/lib/api/reactors';
import { decodeWorldParticipantCard } from '@/lib/api/world-participant-card';
import type { SessionStorage, SessionUser } from '@/lib/api/session';
import { createHttpTransport, type HttpRequest, type HttpTransport } from '@/lib/api/http';
import type { PublicProfileView } from '@/lib/api/public-profile';
import { decodeInitiated, decodeParticipantJoined } from '@/lib/calls/call-decode';
import { callDetailFromRecord, callDetailFromSession } from '@/lib/calls/call-detail';
import { decodeContactAccounts } from '@/lib/contact-card/resolve';
import { decodeNotification } from '@/lib/notifications/record';
import { personOfProfile } from '@/components/shared-locations-map-support';

import { ringRefOf, servedRingOf } from './served-ring';

/**
 * **LE DÉCOR SERVI TRAVERSE TOUS LES DÉCODEURS** (#22224, L12) — chaque
 * charge qui porte une personne garde `profileDecor` jusqu'à la projection
 * que l'écran lit, via `servedRingOf` / `ringRefOf`. Un décodeur qui ne garde
 * que nom et photo perd le contour en silence ; un décor illisible ou absent
 * (ancien serveur) rend `null`, jamais une erreur, jamais un jeton.
 */

const filet: ServedProfileDecorItem = { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null };
const decorWire = { profileDecor: { avatarRing: filet } };
const unreadableWire = { profileDecor: { avatarRing: { pack: 'Mauvais Pack!', item: 'x', origin: 'builtin', contract: null } } };

const expectRing = (person: unknown): void => {
  expect(servedRingOf(person)).toEqual(filet);
  expect(ringRefOf(person)).toEqual({ ringRef: filet });
};

const expectBare = (person: unknown): void => {
  expect(servedRingOf(person)).toBeNull();
  expect(ringRefOf(person)).toEqual({});
};

describe('notifications — l’acteur garde son contour (#22224)', () => {
  const servie = (actor: unknown) => ({
    id: 'n1',
    userId: 'u-viewer',
    type: 'new_message',
    title: 'Amina Diallo vous a écrit',
    subtitle: null,
    content: 'On se voit à 18 h ?',
    actor,
    context: { conversationId: 'c1', conversationTitle: 'Équipe', conversationType: 'group' },
    metadata: {},
    state: { isRead: false, readAt: null, createdAt: '2026-09-13T08:00:00.000Z' },
    delivery: { emailSent: false, pushSent: true },
  });
  const actor = { id: 'u-amina', username: 'amina', displayName: 'Amina Diallo', avatar: null };

  test('décor servi ⇒ le contour de l’acteur est récupérable', () => {
    expectRing(decodeNotification(servie({ ...actor, ...decorWire }))?.actor);
  });

  test('absent ou illisible ⇒ avatar nu, notification intacte', () => {
    expectBare(decodeNotification(servie(actor))?.actor);
    const unreadable = decodeNotification(servie({ ...actor, ...unreadableWire }));
    expect(unreadable?.actor?.displayName).toBe('Amina Diallo');
    expectBare(unreadable?.actor);
  });
});

describe('appels — journal, session, fiche et temps réel (#22224)', () => {
  const wireRecord = (peer: unknown, participants: readonly unknown[] = []) => ({
    callId: '64f0c0ffee00000000000a01',
    conversationId: '64f0c0ffee00000000000c01',
    conversationType: 'direct',
    conversationTitle: null,
    conversationAvatar: null,
    mode: 'p2p',
    status: 'ended',
    endReason: 'completed',
    direction: 'outgoing',
    isVideo: false,
    startedAt: '2026-09-13T09:00:00.000Z',
    answeredAt: '2026-09-13T09:00:04.000Z',
    endedAt: '2026-09-13T09:03:09.000Z',
    durationSec: 185,
    peer,
    participants,
  });
  const peer = { userId: 'u-ada', username: 'ada', displayName: 'Ada Lovelace', avatar: 'https://cdn.test/ada.jpg' };

  test('decodeCallRecord garde le contour du pair et des participants', () => {
    const record = decodeCallRecord(
      wireRecord({ ...peer, ...decorWire }, [{ participantId: 'p-ada', username: 'ada', displayName: 'Ada', avatar: null, ...decorWire }]),
    );
    expectRing(record?.peer);
    expectRing(record?.participants[0]);
  });

  test('sans décor, le pair reste décodable et nu', () => {
    const record = decodeCallRecord(wireRecord(peer));
    expect(record?.peer?.displayName).toBe('Ada Lovelace');
    expectBare(record?.peer);
  });

  test('la fiche depuis le journal porte le contour du pair et des participants', () => {
    const record = decodeCallRecord(
      wireRecord({ ...peer, ...decorWire }, [{ participantId: 'p-ada', username: 'ada', displayName: 'Ada', avatar: null, ...decorWire }]),
    );
    expect(record).not.toBeNull();
    const detail = callDetailFromRecord(record!, 'Inconnu');
    expectRing(detail);
    expectRing(detail.participants[0]);
  });

  test('decodeCallSession garde le contour servi sous `user`', () => {
    const session = decodeCallSession({
      id: '64f0c0ffee00000000000a01',
      conversationId: '64f0c0ffee00000000000c01',
      initiatorId: 'u-ada',
      status: 'active',
      metadata: { type: 'video' },
      startedAt: '2026-09-26T09:00:00.000Z',
      answeredAt: '2026-09-26T09:00:04.000Z',
      duration: null,
      participants: [
        { id: 'p1', userId: 'u-ada', leftAt: null, user: { id: 'u-ada', username: 'ada', displayName: 'Ada Lovelace', avatar: null, ...decorWire } },
        { id: 'p2', userId: 'u-me', leftAt: null, user: { id: 'u-me', username: 'moi', displayName: 'Moi', avatar: null } },
        { id: 'p3', userId: 'u-ben', leftAt: null, user: { id: 'u-ben', username: 'ben', displayName: 'Ben', avatar: null, ...decorWire } },
      ],
    });
    expectRing(session?.participants[0]);
    expectBare(session?.participants[1]);
    const detail = session === null ? null : callDetailFromSession(session, { viewerId: 'u-me', unknown: 'Inconnu' });
    expectRing(detail);
    expectRing(detail?.participants[0]);
  });

  test('le temps réel (initiated / joined) garde le contour de la personne', () => {
    const initiated = decodeInitiated({
      callId: 'c1',
      conversationId: 'cv1',
      type: 'video',
      initiator: { userId: 'u-ada', displayName: 'Ada', avatar: null, ...decorWire },
      participants: [{ userId: 'u-ada', displayName: 'Ada', avatar: null, ...decorWire }],
    });
    expectRing(initiated?.initiator);
    expectRing(initiated?.participants[0]);
    const joined = decodeParticipantJoined({ callId: 'c1', participant: { userId: 'u-ben', displayName: 'Ben', avatar: null, ...decorWire } });
    expectRing(joined?.person);
  });
});

describe('réacteurs, arrivées, en commun (#22224)', () => {
  test('parseReactorGroups garde le contour du réacteur', () => {
    const groups = parseReactorGroups({ reactions: [{ emoji: '❤️', users: [{ username: 'awa', avatar: null, ...decorWire }] }] });
    expectRing(groups[0]?.reactors[0]);
  });

  test('un réacteur sans décor ou illisible reste nu', () => {
    const groups = parseReactorGroups({
      reactions: [{ emoji: '❤️', users: [{ username: 'awa', avatar: null }, { username: 'ben', avatar: null, ...unreadableWire }] }],
    });
    expectBare(groups[0]?.reactors[0]);
    expectBare(groups[0]?.reactors[1]);
  });

  test('decodeShareLinkArrivalsPage garde le contour de l’arrivée', () => {
    const page = decodeShareLinkArrivalsPage({
      arrivals: [{ displayName: 'Awa', avatar: null, isAnonymous: false, country: 'FR', language: 'fr', joinedAt: '2026-09-01T10:00:00.000Z', ...decorWire }],
      nextCursor: null,
    });
    expectRing(page?.arrivals[0]);
  });

  test('decodeInCommon garde le contour des amis en commun, pas des communautés', () => {
    const decoded = decodeInCommon({
      parts: {
        communities: { state: 'open', total: 1, items: [{ id: 'co1', identifier: 'co1', name: 'Communauté', avatar: null, isPrivate: false }] },
        friends: { state: 'open', total: 1, items: [{ id: 'u-awa', username: 'awa', displayName: 'Awa', avatar: null, ...decorWire }] },
        media: { state: 'locked', circle: 'friends' },
      },
    });
    expectRing(decoded.friends.state === 'open' ? decoded.friends.items[0] : null);
    expectBare(decoded.communities.state === 'open' ? decoded.communities.items[0] : null);
  });
});

describe('fiche contact et carte du monde (#22224)', () => {
  const accountWire = {
    userId: '507f1f77bcf86cd799439022',
    displayName: 'Awa Diallo',
    username: 'awa',
    avatarUrl: null,
    bannerUrl: null,
    bio: 'Photographe',
    relation: 'none',
  };

  test('decodeContactAccounts garde le contour servi', () => {
    const [account] = decodeContactAccounts({ accounts: [{ ...accountWire, ...decorWire }] });
    expect(account?.displayName).toBe('Awa Diallo');
    expectRing(account);
  });

  test('sans décor, le compte reste décodable et nu ; le schéma fermé déclare le décor comme optionnel', () => {
    const [account] = decodeContactAccounts({ accounts: [accountWire] });
    expect(account?.username).toBe('awa');
    expectBare(account);
    expect('profileDecor' in publicContactAccountSchema.properties).toBe(true);
    expect(publicContactAccountSchema.required).not.toContain('profileDecor');
  });

  test('decodeWorldParticipantCard garde le contour servi', () => {
    const card = decodeWorldParticipantCard({
      participantId: '66f0a1b2c3d4e5f6a7b8c9d0',
      participantType: 'user',
      displayName: 'Nour Haddad',
      avatar: null,
      username: 'nour',
      conversationRole: 'member',
      accountRole: 'USER',
      languages: { conversation: 'ar', system: 'ar', regional: 'fr', customDestination: null, deviceLocale: 'fr-FR' },
      country: 'SN',
      client: null,
      joinedAt: '2026-10-11T08:00:00.000Z',
      shareLink: null,
      status: 'active',
      accountDetailsWithheld: false,
      ...decorWire,
    });
    expect(card?.displayName).toBe('Nour Haddad');
    expectRing(card);
  });
});

describe('vues et accusés — le transport ne laisse pas passer un décor illisible (#22224)', () => {
  const stubTransport = (handler: (request: HttpRequest) => unknown): HttpTransport =>
    ({ request: async (request: HttpRequest) => handler(request) as never }) as unknown as HttpTransport;
  const viewerRow = { id: 'u-1', username: 'awa', displayName: 'Awa', avatarUrl: null, viewedAt: '2026-09-24T10:00:00Z', reaction: null };

  test('fetchStoryViewers garde le contour servi d’un lecteur', async () => {
    const result = await fetchStoryViewers({
      source: 'gateway',
      transport: stubTransport(() => ({ ok: true, data: { viewers: [{ ...viewerRow, ...decorWire }] } })),
      postId: 'p-1',
    });
    expect(result.ok).toBe(true);
    if (result.ok) expectRing(result.data.viewers[0]);
  });

  test('un décor illisible ne voyage pas tel quel dans la liste des vues', async () => {
    const result = await fetchStoryViewers({
      source: 'gateway',
      transport: stubTransport(() => ({ ok: true, data: { viewers: [{ ...viewerRow, ...unreadableWire }] } })),
      postId: 'p-1',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expectBare(result.data.viewers[0]);
      expect(JSON.stringify(result.data.viewers[0])).not.toContain('Mauvais Pack!');
    }
  });

  test('fetchMessageReceiptsPeople garde le contour servi et normalise l’illisible', async () => {
    const impl = async (_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> =>
      new Response(
        JSON.stringify({
          success: true,
          data: {
            detail: 'people',
            messageIds: ['m9'],
            people: [
              { participantId: 'p1', displayName: 'Alice', avatar: null, deliveredAt: null, receivedAt: null, readAt: null, readDevice: null, ...decorWire },
              { participantId: 'p2', displayName: 'Bob', avatar: null, deliveredAt: null, receivedAt: null, readAt: null, readDevice: null, ...unreadableWire },
            ],
            pagination: { total: 2, limit: 100, offset: 0, hasMore: false, nextCursor: null },
          },
        }),
        { status: 200 },
      );
    const result = await fetchMessageReceiptsPeople({
      source: 'gateway',
      transport: createHttpTransport({ base: '', fetchImpl: impl as typeof fetch }),
      conversationId: 'c1',
      messageId: 'm9',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expectRing(result.data.people[0]);
      expectBare(result.data.people[1]);
      expect(JSON.stringify(result.data.people[1])).not.toContain('Mauvais Pack!');
    }
  });
});

describe('positions partagées et coffre d’appareil (#22224)', () => {
  test('personOfProfile porte le contour du profil public vers la carte', () => {
    const view = {
      profile: { id: 'u-nour', username: 'nour', displayName: 'Nour', avatar: null, banner: null, bio: null, createdAt: null, decor: { avatarRing: filet, banner: null, bannerFrame: null } },
      stats: null,
      relation: 'none',
      isSelf: false,
      blockedByViewer: false,
      relationRequestId: null,
      presence: null,
    } as unknown as PublicProfileView;
    expectRing(personOfProfile(view, Date.UTC(2026, 8, 27)));
  });

  test('un profil sans décor donne une personne nue', () => {
    const view = {
      profile: { id: 'u-nour', username: 'nour', displayName: 'Nour', avatar: null, banner: null, bio: null, createdAt: null },
      stats: null,
      relation: 'none',
      isSelf: false,
      blockedByViewer: false,
      relationRequestId: null,
      presence: null,
    } as unknown as PublicProfileView;
    expectBare(personOfProfile(view, Date.UTC(2026, 8, 27)));
  });

  const memoryStorage = (seed: Readonly<Record<string, string>> = {}): SessionStorage => {
    const raw = new Map(Object.entries(seed));
    return {
      getItem: (key) => raw.get(key) ?? null,
      setItem: (key, value) => {
        raw.set(key, value);
      },
      removeItem: (key) => {
        raw.delete(key);
      },
    };
  };

  test('le coffre persiste le contour à la connexion et le relit', () => {
    const vault = createAccountVault({ storage: memoryStorage(), now: () => Date.UTC(2026, 8, 27), origin: 'https://api.test' });
    const user = { id: 'a1', username: 'alice', displayName: 'Alice', avatar: 'https://cdn/a.png', ...decorWire } as unknown as SessionUser;
    vault.noteActive(user);
    expectRing(vault.list()[0]?.user);
  });

  test('un ancien coffre sans champ reste lisible, et un décor illisible ne le casse pas', () => {
    const seed = {
      'meeshy.accounts': JSON.stringify({
        accounts: [{ user: { id: 'old', username: 'old' }, keepsSession: true, lastActiveAt: 1, session: null, origin: 'https://api.test' }],
      }),
    };
    const vault = createAccountVault({ storage: memoryStorage(seed), now: () => Date.UTC(2026, 8, 27), origin: 'https://api.test' });
    expect(vault.list()).toHaveLength(1);
    expectBare(vault.list()[0]?.user);
    vault.noteActive({ id: 'b2', username: 'bob', ...unreadableWire } as unknown as SessionUser);
    expect(vault.list()).toHaveLength(2);
    expectBare(vault.list().find((account) => account.user.id === 'b2')?.user);
  });
});
