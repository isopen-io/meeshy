import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';
import { InfiniteQueryObserver } from '@tanstack/react-query';

import { credentialFromSession } from './client';
import { flattenFriendRequests, friendRequestsQueryKey, friendRequestsQueryOptions, FRIENDS_QUERY_PREFIX, FRIENDS_STALE_TIME, type FriendRequestsData } from './friend-requests';
import { FRIENDS_CATCH_UP_ROOTS } from './friends-keys';
import { createHttpTransport } from './http';
import { createAppQueryClient } from './query-client';
import { catchUpFirstAuthentication } from './realtime-thread-catch-up';
import { createSessionStore, sessionIdentityKey, type SessionStorage } from './session';

/**
 * **LA LECTURE PARTAGÉE DES DEMANDES EN ATTENTE, PENDANT SON VOL** (#26653) — elle appartient à la session qui l'a
 * lancée, et elle ne dit rien de ce qui est arrivé après son départ.
 *
 * Le banc est celui de l'application : sa session, son `QueryClient`, son transport, ses décodeurs. On compte les `GET`.
 */
const T0 = Date.UTC(2026, 11, 28, 10, 0, 0);
const ME = '64f0c0ffee0000000000b001';
const LEA = '64f0c0ffee0000000000b002';
const PIA = '64f0c0ffee0000000000b003';
const NORA = '64f0c0ffee0000000000b004';
const OTHER_ACCOUNT = '64f0c0ffee0000000000b009';

const person = (id: string) => ({ id, username: id.slice(-4), displayName: null, avatar: null, isOnline: false, lastActiveAt: null, firstName: null, lastName: null, contactName: null });
/** Une ligne telle que `GET /directory/friend-requests` la sert. */
const served = (id: string, senderId: string, receiverId: string) => ({
  id,
  senderId,
  receiverId,
  message: null,
  status: 'pending',
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
  respondedAt: null,
  targetLevel: null,
  sender: person(senderId),
  receiver: person(receiverId),
});
const FROM_LEA = served('demande-de-lea', LEA, ME);
const FROM_NORA = served('demande-de-nora', NORA, ME);
const TO_PIA = served('demande-a-pia', ME, PIA);

type Call = { readonly query: string; readonly signal: AbortSignal | null; readonly answer: (rows: readonly unknown[]) => Promise<void>; readonly refuse: () => Promise<void>; readonly breakDown: () => Promise<void> };

const memory = (): SessionStorage => {
  const data = new Map<string, string>();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value), removeItem: (key) => void data.delete(key) };
};
const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 1));
/** Le temps passe entre deux gestes : une réponse et le départ de la lecture suivante n'ont jamais la même date. */
const later = (ms = 1_000): void => void setSystemTime(new Date(Date.now() + ms));

const running: (() => void)[] = [];
afterEach(() => {
  running.splice(0).forEach((stop) => stop());
  setSystemTime();
});

/**
 * `deaf` : une requête coupée ne se règle pas pour autant. `linked: false` : un cache que le changement de compte ne
 * vide pas — l'identité de la lecture est alors la seule garde.
 */
function opened({ deaf = false, linked = true }: { readonly deaf?: boolean; readonly linked?: boolean } = {}) {
  setSystemTime(new Date(T0));
  const session = createSessionStore({ storage: memory(), now: () => T0 });
  const signIn = (id: string): void => session.getState().establish({ user: { id, username: id }, token: `jwt-${id}`, sessionToken: `s-${id}`, expiresIn: 86_400 });
  signIn(ME);
  const busterOf = (userId: string | null): string => `banc:${userId ?? 'anonymous'}`;
  const client = createAppQueryClient({ storage: memory(), buster: busterOf(ME), busterOf, ...(linked ? { session } : {}) });
  client.mount();
  running.push(() => client.unmount());

  const calls: Call[] = [];
  const fetchImpl = ((url: string, init: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const signal = init.signal ?? null;
      const settled = async (status: number, body: unknown) => {
        later();
        resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
        for (let i = 0; i < 5; i += 1) await turn();
      };
      if (!deaf) signal?.addEventListener('abort', () => reject(new DOMException('coupée', 'AbortError')));
      const { searchParams } = new URL(url);
      calls.push({
        query: `${searchParams.get('direction')} ${searchParams.get('status')}`,
        signal,
        answer: (rows) => settled(200, { success: true, data: rows, pagination: { hasMore: false, nextCursor: null, limit: 100 } }),
        refuse: () => settled(400, { success: false, error: 'querystring/direction must be equal to one of the allowed values' }),
        breakDown: () => settled(503, { success: false, error: 'Service unavailable' }),
      });
    })) as unknown as typeof fetch;
  const transport = createHttpTransport({
    base: 'https://gate.test/api/v1',
    credential: () => credentialFromSession(session.getState().session),
    identity: () => sessionIdentityKey(session.getState().session),
    fetchImpl,
  });
  const deps = { source: 'gateway' as const, transport };

  return {
    client,
    calls,
    asked: () => calls.map(({ query }) => query),
    signIn,
    signOut: () => session.getState().clearSession(),
    /** Un écran qui montre ce panier ; rend de quoi le quitter. */
    show: async (bucket: 'received' | 'sent') => {
      later();
      const stop = new InfiniteQueryObserver(client, friendRequestsQueryOptions(deps, bucket)).subscribe(() => undefined);
      running.push(stop);
      await turn();
      return stop;
    },
    event: async () => {
      later();
      void client.invalidateQueries({ queryKey: FRIENDS_QUERY_PREFIX });
      await turn();
    },
    held: (bucket: 'received' | 'sent') => {
      const data = client.getQueryData<FriendRequestsData>(friendRequestsQueryKey(bucket));
      return data === undefined ? undefined : flattenFriendRequests(data).map(({ id }) => id);
    },
    outdated: (bucket: 'received' | 'sent') => client.getQueryState(friendRequestsQueryKey(bucket))?.isInvalidated,
    call: (index: number): Call => {
      const call = calls[index];
      if (call === undefined) throw new Error(`aucune lecture n° ${index + 1}`);
      return call;
    },
  };
}

describe('la lecture en vol appartient à la session qui l’a lancée', () => {
  test('changer de compte pendant la lecture, puis revenir : les demandes se relisent', async () => {
    const app = opened();
    const leave = await app.show('received');
    app.signIn(OTHER_ACCOUNT);
    leave();
    await app.call(0).answer([FROM_LEA]);
    app.signIn(ME);

    await app.show('received');

    expect(app.asked()).toEqual(['any pending', 'any pending']);
    await app.call(1).answer([FROM_LEA, FROM_NORA]);
    expect(app.held('received')).toEqual(['demande-de-lea', 'demande-de-nora']);
  });

  test('une passerelle muette, une déconnexion, le même compte : une nouvelle lecture part', async () => {
    const app = opened({ deaf: true });
    const leave = await app.show('received');
    app.signOut();
    leave();
    app.signIn(ME);

    await app.show('received');
    await app.show('sent');

    expect(app.asked()).toEqual(['any pending', 'any pending']);
    await app.call(1).answer([FROM_LEA, TO_PIA]);
    expect([app.held('received'), app.held('sent')]).toEqual([['demande-de-lea'], ['demande-a-pia']]);
  });

  test('la requête du compte quitté est coupée, et sa réponse n’entre pas au cache du suivant', async () => {
    const app = opened({ deaf: true });
    const leave = await app.show('received');
    app.signIn(OTHER_ACCOUNT);
    leave();
    app.signIn(ME);
    await app.call(0).answer([FROM_LEA, TO_PIA]);

    expect(app.call(0).signal?.aborted).toBe(true);
    expect([app.held('received'), app.held('sent')]).toEqual([undefined, undefined]);
  });
});

test('même sans cache vidé, un compte ne rejoint pas la lecture d’un autre', async () => {
  const app = opened({ linked: false });
  await app.show('received');
  app.signIn(OTHER_ACCOUNT);
  await app.show('sent');

  expect(app.asked()).toEqual(['any pending', 'any pending']);
  await app.call(1).answer([served('demande-de-l-autre', OTHER_ACCOUNT, LEA)]);
  expect([app.held('received'), app.held('sent')]).toEqual([undefined, ['demande-de-l-autre']]);
});

describe('un événement reçu pendant la lecture', () => {
  test('demandes déjà à l’écran : la seconde réponse reste, la première n’écrit rien', async () => {
    const app = opened({ deaf: true });
    await app.show('received');
    await app.show('sent');
    await app.call(0).answer([]);
    await app.event();
    await app.event();

    expect(app.asked()).toEqual(['any pending', 'any pending', 'any pending']);
    await app.call(2).answer([FROM_NORA, TO_PIA]);
    await app.call(1).answer([]);
    expect([app.held('received'), app.held('sent')]).toEqual([['demande-de-nora'], ['demande-a-pia']]);
    expect(app.calls).toHaveLength(3);
  });

  test('première lecture, rien encore au cache : elle est refaite avant de répondre', async () => {
    const app = opened();
    await app.show('received');
    await app.show('sent');
    await app.event();
    await app.call(0).answer([]);

    expect(app.asked()).toEqual(['any pending', 'any pending']);
    await app.call(1).answer([FROM_NORA, TO_PIA]);
    expect([app.held('received'), app.held('sent')]).toEqual([['demande-de-nora'], ['demande-a-pia']]);
  });

  test('première lecture, un second événement pendant la relecture : c’est la troisième réponse qui reste', async () => {
    const app = opened();
    await app.show('received');
    await app.event();
    await app.call(0).answer([]);
    await app.event();
    await app.call(1).answer([FROM_LEA]);

    expect(app.asked()).toEqual(['any pending', 'any pending', 'any pending']);
    await app.call(2).answer([FROM_LEA, FROM_NORA]);
    expect(app.held('received')).toEqual(['demande-de-lea', 'demande-de-nora']);
  });

  test('l’écran quitté pendant la lecture, l’événement, puis l’écran de l’autre panier : il ne rejoint pas la lecture d’avant', async () => {
    const app = opened();
    const leave = await app.show('received');
    await app.call(0).answer([]);
    leave();
    await app.event();
    const leaveAgain = await app.show('received');
    leaveAgain();
    await app.event();
    await app.show('sent');

    expect(app.asked()).toEqual(['any pending', 'any pending', 'any pending']);
    await app.call(1).answer([]);
    await app.call(2).answer([TO_PIA]);
    expect(app.held('sent')).toEqual(['demande-a-pia']);
  });

  test('une panne reçue après l’événement garde son recul : rien ne repart aussitôt', async () => {
    const app = opened();
    await app.show('received');
    await app.event();
    await app.call(0).breakDown();

    expect(app.asked()).toEqual(['any pending']);
  });

  test('un seul panier à l’écran : les deux gardent la seconde réponse', async () => {
    const app = opened();
    const leave = await app.show('sent');
    await app.call(0).answer([]);
    leave();
    await app.show('received');
    await app.event();
    await app.event();
    await app.call(app.calls.length - 1).answer([FROM_NORA, TO_PIA]);

    expect([app.held('received'), app.held('sent')]).toEqual([['demande-de-nora'], ['demande-a-pia']]);
    expect([app.outdated('received'), app.outdated('sent')]).toEqual([false, false]);
    expect(app.calls).toHaveLength(3);
  });
});

describe('ce que cela ne coûte pas', () => {
  test('un panier relancé seul emmène l’autre, qui attendait la même lecture : une de plus, jamais deux qui se coupent', async () => {
    const app = opened();
    await app.show('received');
    await app.show('sent');
    await app.call(0).answer([]);
    await app.event();
    void app.client.refetchQueries({ queryKey: friendRequestsQueryKey('sent') });
    for (let i = 0; i < 5; i += 1) await turn();

    expect(app.asked()).toEqual(['any pending', 'any pending', 'any pending']);
    expect(app.calls.map(({ signal }) => signal?.aborted)).toEqual([false, true, false]);
    await app.call(2).answer([FROM_NORA, TO_PIA]);
    expect([app.held('received'), app.held('sent')]).toEqual([['demande-de-nora'], ['demande-a-pia']]);
  });

  test('quitter l’écran pendant la lecture puis y revenir rejoint la même', async () => {
    const app = opened();
    const leave = await app.show('received');
    leave();
    await app.show('received');
    await app.call(0).answer([FROM_LEA]);

    expect(app.held('received')).toEqual(['demande-de-lea']);
    expect(app.calls).toHaveLength(1);
  });

  test('la première connexion au temps réel laisse finir la lecture de l’ouverture ; l’autre panier garde sa marque', async () => {
    const app = opened();
    const leave = await app.show('received');
    await app.call(0).answer([]);
    leave();
    later(FRIENDS_STALE_TIME);
    await app.show('received');
    catchUpFirstAuthentication(app.client, FRIENDS_CATCH_UP_ROOTS.map((queryKey) => ({ queryKey, exact: false })));
    await app.call(1).answer([FROM_LEA]);

    expect(app.held('received')).toEqual(['demande-de-lea']);
    expect(app.calls).toHaveLength(2);
    expect([app.outdated('received'), app.outdated('sent')]).toEqual([false, true]);
    await app.show('sent');
    await app.call(2).answer([FROM_LEA, TO_PIA]);
    expect(app.held('sent')).toEqual(['demande-a-pia']);
  });
});

test('une passerelle qui refuse la lecture commune : un événement pendant le vol relit chaque sens chez lui', async () => {
  const app = opened();
  await app.show('received');
  await app.show('sent');
  await app.event();
  await app.call(0).refuse();

  expect(app.asked()).toEqual(['any pending', 'received pending', 'sent pending']);
  await app.call(1).answer([FROM_NORA]);
  await app.call(2).answer([TO_PIA]);
  expect([app.held('received'), app.held('sent')]).toEqual([['demande-de-nora'], ['demande-a-pia']]);
});
