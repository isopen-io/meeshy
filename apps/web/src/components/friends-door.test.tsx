import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { engagementStore } from '@/lib/api/conversation-engagement';
import { CONVERSATIONS_QUERY_KEY } from '@/lib/api/conversations';
import { VIEWER_ID } from '@/lib/api/fixtures-base';
import { fixtureFriendSuggestions } from '@/lib/api/fixtures-friend-suggestions';
import { FRIEND_SUGGESTIONS_QUERY_KEY } from '@/lib/api/friends-keys';
import { suggestionsSeen } from '@/lib/view/suggestions-seen';
import { fixtureFriendRequests, resetFixtureFriendsForTests } from '@/lib/api/fixtures-friends';
import { performRespondToRequest } from '@/lib/api/friend-actions';
import {
  FRIENDS_QUERY_PREFIX,
  flattenFriendRequests,
  friendRequestsQueryKey,
  type FriendRequestRecord,
  type FriendRequestsData,
} from '@/lib/api/friend-requests';
import type { HttpTransport } from '@/lib/api/http';
import { ENGAGEMENT_PROGRESS_QUERY_KEY } from '@/lib/api/game-state-order';
import { appQueryClient } from '@/lib/api/query-client';
import { gamePrefs } from '@/lib/game/preferences';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { notificationListKey, type NotificationsInfiniteData } from '@/lib/api/notifications';
import { RELATION_LINKS_QUERY_KEY, type RelationLink } from '@/lib/api/relations';
import type { NotificationRecord } from '@/lib/notifications/record';
import { localDayOf } from '@/lib/view/engagement-pill';
import type { IntervalClock } from '@/lib/view/interval-clock';

import { FriendsDoor, friendsDoorLabel } from './friends-door';

/**
 * **LA PORTE « AMIS » PORTE LES DEMANDES REÇUES** (#21315) — la pastille que
 * le barreau « Découvrir » de l'échelle portait (#6321), relogée.
 *
 * Le nombre vient du panier `received` de `friend-requests.ts`. Le témoin qui
 * compte ne pose pas le cache à la main : il REFUSE une demande par le geste
 * de l'écran (`performRespondToRequest`), et c'est la pastille qui doit baisser
 * avant la réponse. Une porte qui lirait une seconde requête resterait à 3.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadInterfaceCatalog('en')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  appQueryClient.removeQueries({ queryKey: FRIENDS_QUERY_PREFIX });
  appQueryClient.removeQueries({ queryKey: ENGAGEMENT_PROGRESS_QUERY_KEY });
  appQueryClient.removeQueries({ queryKey: CONVERSATIONS_QUERY_KEY });
  appQueryClient.removeQueries({ queryKey: notificationListKey('all') });
  engagementStore.getState().clear();
  gamePrefs.set({ hidden: false });
  resetFixtureFriendsForTests();
});

function monter(clock?: IntervalClock): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<FriendsDoor language="fr" {...(clock === undefined ? {} : { clock })} />);
  });
}

/** Une horloge tenue à la main : `tourner()` fait passer trois secondes. */
function horloge(): { readonly clock: IntervalClock; readonly tourner: () => void; readonly abonnes: () => number } {
  const listeners = new Set<(now: number) => void>();
  return {
    clock: {
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
    tourner: () => act(() => listeners.forEach((listener) => listener(Date.now()))),
    abonnes: () => listeners.size,
  };
}

const porte = () => container.querySelector('a[data-friends-door]');
const pastille = () => porte()?.querySelector('[data-unread]') ?? null;
const niveau = () => porte()?.querySelector('[data-friends-level]') ?? null;
const flamme = () => porte()?.querySelector('[data-friends-play], [data-friends-flame]') ?? null;

type Duo = { readonly status: string; readonly role: 'inviter' | 'invitee' | null; readonly progress: { readonly mineDone: boolean } | null };

function servirDuo(duo: Duo): void {
  act(() => {
    appQueryClient.setQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY, { game: { duo } });
  });
}

async function attendre(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !condition(); i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

const gesteDeps = {
  source: 'fixtures' as const,
  transport: { request: async () => ({ ok: false, status: 0, error: 'jamais appelé' }) } as unknown as HttpTransport,
  queryClient: appQueryClient,
  isOnline: () => true,
  viewerId: () => 'u-viewer',
};

const recues = (): readonly FriendRequestRecord[] =>
  flattenFriendRequests(appQueryClient.getQueryData<FriendRequestsData>(friendRequestsQueryKey('received')));

describe('les nouveaux amis suggérés (#26118)', () => {
  // Un autre fichier qui ouvre la vue Amis laisse le jour servi dans l'instance partagée.
  beforeEach(() => suggestionsSeen.forget(VIEWER_ID));
  afterEach(() => suggestionsSeen.forget(VIEWER_ID));

  const servir = () => act(() => void appQueryClient.setQueryData(FRIEND_SUGGESTIONS_QUERY_KEY, fixtureFriendSuggestions()));

  test('ils entrent dans le chiffre et dans le nom, puis en sortent à l’ouverture de la vue Amis', async () => {
    monter();
    await attendre(() => pastille() !== null);
    servir();
    await attendre(() => pastille()?.getAttribute('data-unread') === '5');
    expect(pastille()?.getAttribute('data-unread')).toBe('5');
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 3 demandes reçues, nouveaux amis suggérés : 2, à voir dans tes cercles : Ami');

    act(() => suggestionsSeen.mark(VIEWER_ID, '2026-12-02'));
    expect(pastille()?.getAttribute('data-unread')).toBe('3');
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 3 demandes reçues, à voir dans tes cercles : Ami');
  });

  test('sans demande, le nom les dit seuls', () => {
    expect(friendsDoorLabel('fr', 0, { newSuggestions: 1 })).toBe('Amis, nouveaux amis suggérés : 1');
    expect(friendsDoorLabel('en', 0, { newSuggestions: 2 })).toBe('Friends, new friend suggestions: 2');
  });
});

describe('la porte « Amis » des en-têtes', () => {
  test('elle mène à la vue Amis, cible 44, et se nomme « Amis » sans demande', () => {
    expect(friendsDoorLabel('fr', 0)).toBe('Amis');
    expect(friendsDoorLabel('en', 0)).toBe('Friends');
    monter();
    expect(porte()?.getAttribute('href')).toBe('/discover');
    expect(porte()?.className).toContain('size-11');
  });

  test('trois demandes reçues servies : « 3 » en pastille de coin, et le nom le dit une fois', async () => {
    monter();
    await attendre(() => pastille() !== null);

    expect(pastille()?.getAttribute('data-unread')).toBe('3');
    expect(pastille()?.textContent).toBe('3');
    expect(pastille()?.getAttribute('aria-hidden')).toBe('true');
    expect(pastille()?.getAttribute('data-badge-pose')).toBe('door');
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 3 demandes reçues, à voir dans tes cercles : Ami');
  });

  test('refuser une demande par le geste de l’écran : la pastille baisse AU GESTE, et se tait à zéro', async () => {
    monter();
    await attendre(() => pastille() !== null);

    const [premiere] = recues();
    let issue: Promise<unknown> = Promise.resolve();
    act(() => {
      issue = performRespondToRequest({ request: premiere as FriendRequestRecord, action: 'reject', deps: gesteDeps });
    });
    await attendre(() => pastille()?.getAttribute('data-unread') === '2');
    expect(pastille()?.getAttribute('data-unread')).toBe('2');
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 2 demandes reçues, à voir dans tes cercles : Ami');
    await act(async () => {
      await issue;
    });

    for (const demande of recues()) {
      await act(async () => {
        await performRespondToRequest({ request: demande, action: 'accept', deps: gesteDeps });
      });
    }
    await attendre(() => pastille() === null);
    expect(pastille()).toBeNull();
    expect(porte()?.getAttribute('aria-label')).toBe('Amis');
  });

  test('une page pleine et un curseur restant : « 99+ », jamais un nombre exact qu’on n’a pas lu', async () => {
    monter();
    await attendre(() => pastille() !== null);

    const [modele] = recues();
    const cent = Array.from({ length: 100 }, (_, i) => ({ ...(modele as FriendRequestRecord), id: `f-${i}` }));
    act(() => {
      appQueryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey('received'), { pages: [{ requests: cent, nextCursor: 'suite' }], pageParams: [null] });
    });
    await attendre(() => pastille()?.textContent === '99+');

    expect(pastille()?.textContent).toBe('99+');
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 99+ demandes reçues, à voir dans tes cercles : Ami');
    expect(friendsDoorLabel('fr', 1)).toBe('Amis, 1 demande reçue');
  });
});

/**
 * **LA PORTE « AMIS » PORTE AUSSI LE JEU ENTRE AMIS** (#21586) — l'invitation en
 * duo qui attend MA réponse entre dans le chiffre ; le duo en cours dont ma part
 * reste à faire se signale d'une flamme SANS chiffre. Les deux se lisent dans le
 * cache du bloc `game` (aucune requête), et « Jeu masqué » les retire sans
 * toucher aux demandes.
 */
describe('la porte « Amis » et le jeu entre amis', () => {
  test('une invitation en duo à accepter s’ajoute aux trois demandes : « 4 », et le nom dit les deux', async () => {
    monter();
    await attendre(() => pastille() !== null);
    servirDuo({ status: 'invited', role: 'invitee', progress: null });
    await attendre(() => pastille()?.getAttribute('data-unread') === '4');

    expect(pastille()?.getAttribute('data-unread')).toBe('4');
    expect(flamme()).toBeNull();
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 3 demandes reçues, une invitation en duo, à voir dans tes cercles : Ami');
  });

  test('un duo en cours dont ma part reste à faire : aucune flamme sur le bouton, et le nom ne la dit plus (#22738)', async () => {
    monter();
    await attendre(() => pastille() !== null);
    servirDuo({ status: 'active', role: 'inviter', progress: { mineDone: false } });
    await attendre(() => false);

    expect(flamme()).toBeNull();
    expect(pastille()?.getAttribute('data-unread')).toBe('3');
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 3 demandes reçues, à voir dans tes cercles : Ami');
  });

  test('« Jeu masqué » retire l’invitation et la flamme, jamais les demandes', async () => {
    monter();
    await attendre(() => pastille() !== null);
    servirDuo({ status: 'invited', role: 'invitee', progress: null });
    await attendre(() => pastille()?.getAttribute('data-unread') === '4');
    act(() => {
      gamePrefs.set({ hidden: true });
    });
    await attendre(() => pastille()?.getAttribute('data-unread') === '3');

    expect(pastille()?.getAttribute('data-unread')).toBe('3');
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 3 demandes reçues, à voir dans tes cercles : Ami');
  });

  test('le nom se compose sans demande, et dans la langue de l’interface', () => {
    expect(friendsDoorLabel('fr', 0, { duoInvitation: true })).toBe('Amis, une invitation en duo');
    expect(friendsDoorLabel('en', 2, { levels: ['BLOOD', 'FRIEND'] })).toBe('Friends, 2 requests received, waiting in your circles: Blood and Friend');
    expect(friendsDoorLabel('fr', 0, { levels: ['BLOOD', 'CLOSE', 'ACQUAINTANCE'] })).toBe('Amis, à voir dans tes cercles : Sang, Proche et Connaissance');
  });
});

describe('la flamme d’amitié ne monte plus sur le bouton (#22738)', () => {
  const vide: FriendRequestsData = { pages: [{ requests: [], nextCursor: null }], pageParams: [null] };
  const hier = localDayOf(Date.now() - 86_400_000);

  test('rien n’attend et une série court depuis hier : ni flamme ni pastille, le nom dit « Amis »', async () => {
    appQueryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey('received'), vide);
    const accepted = fixtureFriendRequests('accepted');
    const bruno = accepted[0];
    if (bruno === undefined) throw new Error('le port de recette sert un ami');
    monter();
    act(() => {
      appQueryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey('accepted'), { pages: [{ requests: accepted, nextCursor: null }], pageParams: [null] });
      appQueryClient.setQueryData(CONVERSATIONS_QUERY_KEY, {
        pages: [{ conversations: [{ id: 'c-bruno', type: 'direct', participants: [{ userId: bruno.receiverId }, { userId: bruno.senderId }] }] }],
        pageParams: [null],
      });
      engagementStore.getState().apply({ conversationId: 'c-bruno', totalPoints: 40, streakDays: 5, day: hier, todayPoints: 0 });
    });
    await attendre(() => false);

    expect(flamme()).toBeNull();
    expect(niveau()).toBeNull();
    expect(pastille()).toBeNull();
    expect(porte()?.getAttribute('aria-label')).toBe('Amis');
  });
});

/**
 * **LA PASTILLE DE COIN DIT LE CERCLE QUI M'ATTEND** (#22738) — l'icône centrale du niveau (`RELATION_LEVEL_PRESENTATION`),
 * du plus élevé au plus bas ; plusieurs niveaux tournent toutes les trois secondes ; rien n'attend, rien ne paraît.
 */
describe('la pastille de niveau du bouton Amis', () => {
  const vide: FriendRequestsData = { pages: [{ requests: [], nextCursor: null }], pageParams: [null] };

  const lien = (effectiveLevel: RelationLink['effectiveLevel'], eligibleFor: RelationLink['eligibleFor']): RelationLink => ({
    userId: `u-${effectiveLevel}`,
    effectiveLevel,
    grantedByMe: effectiveLevel,
    since: null,
    progress: { activeWeeks: 0, needed: null, missing: [] },
    eligibleFor,
  });

  const notification = (id: string, type: string, isRead: boolean): NotificationRecord =>
    ({ id, type, title: null, content: '', actor: null, context: {}, metadata: {}, state: { isRead, createdAt: '2026-12-07T10:00:00.000Z' } }) as unknown as NotificationRecord;

  const servirNotifications = (notifications: readonly NotificationRecord[]): void =>
    act(() => {
      appQueryClient.setQueryData<NotificationsInfiniteData>(notificationListKey('all'), { pages: [{ notifications, hasMore: false, nextCursor: null }], pageParams: [undefined] });
    });

  test('trois demandes d’ami : la poignée de main de l’Ami, décorative, et rien ne tourne', async () => {
    const { clock, abonnes } = horloge();
    monter(clock);
    await attendre(() => niveau() !== null);

    expect(niveau()?.getAttribute('data-friends-level')).toBe('FRIEND');
    expect(niveau()?.textContent).toBe('🤝');
    expect(niveau()?.getAttribute('aria-hidden')).toBe('true');
    expect(abonnes()).toBe(0);
  });

  test('rien n’attend : aucune pastille de niveau', async () => {
    appQueryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey('received'), vide);
    monter();
    await attendre(() => false);

    expect(niveau()).toBeNull();
    expect(porte()?.getAttribute('aria-label')).toBe('Amis');
  });

  test('un lien éligible au Sang, sans aucune demande : la goutte, sans chiffre, et le nom le dit', async () => {
    appQueryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey('received'), vide);
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [lien('CLOSE', 'BLOOD')]);
    monter();
    await attendre(() => niveau() !== null);

    expect(niveau()?.textContent).toBe('🩸');
    expect(pastille()).toBeNull();
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, à voir dans tes cercles : Sang');
  });

  test('une promotion en Connaissance non lue : la main qui salue ; lue, plus rien', async () => {
    appQueryClient.setQueryData<FriendRequestsData>(friendRequestsQueryKey('received'), vide);
    monter();
    servirNotifications([notification('n1', 'relation_acquaintance', false), notification('n2', 'new_message', false)]);
    await attendre(() => niveau() !== null);
    expect(niveau()?.getAttribute('data-friends-level')).toBe('ACQUAINTANCE');
    expect(niveau()?.textContent).toBe('👋');

    servirNotifications([notification('n1', 'relation_acquaintance', true), notification('n2', 'new_message', false)]);
    await attendre(() => niveau() === null);
    expect(niveau()).toBeNull();
  });

  test('plusieurs niveaux : du plus élevé au plus bas, un par tour de trois secondes, puis on recommence', async () => {
    const { clock, tourner, abonnes } = horloge();
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [lien('CLOSE', 'BLOOD')]);
    monter(clock);
    servirNotifications([notification('n1', 'relation_acquaintance', false)]);
    await attendre(() => pastille() !== null && niveau()?.getAttribute('data-friends-level') === 'BLOOD' && abonnes() === 1);

    const vus = [niveau()?.getAttribute('data-friends-level')];
    for (let tour = 0; tour < 3; tour += 1) {
      tourner();
      vus.push(niveau()?.getAttribute('data-friends-level'));
    }
    expect(vus).toEqual(['BLOOD', 'FRIEND', 'ACQUAINTANCE', 'BLOOD']);
    expect(pastille()?.getAttribute('data-unread')).toBe('3');
    expect(porte()?.getAttribute('aria-label')).toBe('Amis, 3 demandes reçues, à voir dans tes cercles : Sang, Ami et Connaissance');
  });

  test('l’icône qui change se remonte : son entrée s’anime en CSS, que « réduire les animations » coupe sans arrêter le changement', async () => {
    const { clock, tourner, abonnes } = horloge();
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [lien('CLOSE', 'BLOOD')]);
    monter(clock);
    await attendre(() => pastille() !== null && niveau()?.getAttribute('data-friends-level') === 'BLOOD' && abonnes() === 1);
    const avant = niveau()?.querySelector('.friends-door-level__icon');
    tourner();
    const apres = niveau()?.querySelector('.friends-door-level__icon');

    expect(apres?.textContent).toBe('🤝');
    expect(apres).not.toBe(avant);
  });
});
