import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { resolveReaderLanguages } from '../reader';
import type { SafeStorage } from '../storage';
import { createAccountVault } from './accounts';
import { createHttpTransport } from './http';
import { MY_PROFILE_QUERY_KEY, myProfileQueryOptions, type MyProfile } from './profile';
import { bindProfileEdits } from './profile-edit-queue';
import { performProfileEdit } from './profile-actions';
import {
  onProfileEditRefused,
  parseProfileEdit,
  profileEditQueueFor,
  profileEditsStorageKey,
  replayProfileEdits,
  restorePendingProfileEdits,
  type ProfileEditDeps,
} from './profile-edits';
import { createSessionStore, type SessionStorage, type SessionUser } from './session';

/**
 * LA FILE DES ÉDITIONS DE PROFIL (#6325) — miroir `row-gestures.ts` : une
 * édition faite hors ligne est appliquée aussitôt, persistée PAR CHAMP sous
 * le compte, puis rejouée en FIFO au retour du réseau, un `PATCH` par champ.
 * Succès : la forme SERVIE confirme. Refus permanent : l’entrée part, le
 * champ revient à sa valeur confirmée et le refus est annoncé. Panne
 * transitoire : la file s’arrête, tout reste en attente.
 */

const NOW = Date.UTC(2026, 8, 13, 12, 0, 0);

const memoryStorage = (): SafeStorage & { readonly raw: Map<string, string> } => {
  const raw = new Map<string, string>();
  return {
    raw,
    getItem: (key) => raw.get(key) ?? null,
    setItem: (key, value) => {
      raw.set(key, value);
    },
    removeItem: (key) => {
      raw.delete(key);
    },
  };
};

const signedIn = (params: { readonly storage?: SessionStorage; readonly user?: Partial<SessionUser> } = {}) => {
  const store = createSessionStore({ storage: params.storage ?? memoryStorage(), now: () => NOW });
  store.getState().establish({
    user: { id: 'u-ada', username: 'ada', displayName: 'Ada L.', systemLanguage: 'fr', regionalLanguage: 'de', ...params.user },
    token: 'jeton-de-test',
    sessionToken: 'session-de-test',
    expiresIn: 3600,
  });
  return store;
};

const profileOf = (overrides: Partial<MyProfile> = {}): MyProfile => ({
  id: 'u-ada',
  username: 'ada',
  displayName: 'Ada L.',
  firstName: 'Ada',
  lastName: 'Lovelace',
  bio: '',
  avatar: null,
  banner: null,
  systemLanguage: 'fr',
  regionalLanguage: 'de',
  customDestinationLanguage: null,
  email: { masked: 'a•••@meeshy.example', verified: true },
  phone: null,
  createdAt: '2025-03-14T09:00:00.000Z',
  ...overrides,
});

const wireUser = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  id: 'u-ada',
  username: 'ada',
  email: 'ada@meeshy.example',
  firstName: 'Ada',
  lastName: 'Lovelace',
  displayName: 'Ada L.',
  bio: '',
  avatar: null,
  banner: null,
  systemLanguage: 'fr',
  regionalLanguage: 'de',
  customDestinationLanguage: null,
  emailVerifiedAt: '2026-01-02T00:00:00.000Z',
  createdAt: '2025-03-14T09:00:00.000Z',
  ...overrides,
});

type Reply = { readonly status: number; readonly body: unknown };
type Seen = { readonly url: string; readonly method: string; readonly body: unknown };

/** Une passerelle dont chaque réponse attend qu’on la libère. */
const heldGateway = () => {
  const seen: Seen[] = [];
  const waiting: Array<(reply: Reply) => void> = [];
  const watchers: Array<{ readonly index: number; readonly wake: () => void }> = [];
  const awaited = { count: 0 };
  const wakeArrived = () => {
    watchers.filter((watcher) => watcher.index < seen.length).forEach((watcher) => watcher.wake());
    watchers.splice(0, watchers.length, ...watchers.filter((watcher) => watcher.index >= seen.length));
  };
  const fetchImpl = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    new Promise((resolve, reject) => {
      const rawBody = init?.body;
      seen.push({ url: String(input), method: init?.method ?? 'GET', body: typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody });
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      waiting.push((reply) =>
        resolve(new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json' } })),
      );
      wakeArrived();
    });
  return {
    seen,
    transport: createHttpTransport({ base: 'https://gate.test', fetchImpl: fetchImpl as typeof fetch, timeoutMs: 0 }),
    arrival: (): Promise<void> => {
      const index = awaited.count;
      awaited.count += 1;
      return index < seen.length ? Promise.resolve() : new Promise((wake) => watchers.push({ index, wake }));
    },
    release: (reply: Reply) => waiting.shift()?.(reply),
  };
};

const replayDepsOf = (params: {
  readonly transport: ProfileEditDeps['transport'];
  readonly session: ProfileEditDeps['session'];
  readonly queryClient: QueryClient;
  readonly edits: ProfileEditDeps['edits'];
}): ProfileEditDeps => ({
  source: 'gateway',
  transport: params.transport,
  session: params.session,
  queryClient: params.queryClient,
  accounts: createAccountVault({ storage: memoryStorage(), now: () => NOW }),
  isOnline: () => true,
  edits: params.edits,
});

const readerOf = (store: ReturnType<typeof signedIn>) => {
  const state = store.getState().session;
  return state.status === 'authenticated'
    ? resolveReaderLanguages({ source: 'gateway', session: { status: 'authenticated', user: { ...state.user } } })
    : [];
};

describe('parseProfileEdit — la frontière de confiance', () => {
  test('une entrée bien formée est acceptée, y compris un champ effacé et un précédent nul', () => {
    expect(parseProfileEdit({ field: 'bio', value: 'Pionnière', previous: '' })).toEqual({
      field: 'bio',
      value: 'Pionnière',
      previous: '',
    });
    expect(parseProfileEdit({ field: 'regionalLanguage', value: '', previous: 'de' })).toEqual({
      field: 'regionalLanguage',
      value: '',
      previous: 'de',
    });
    expect(parseProfileEdit({ field: 'displayName', value: 'Ada Lovelace', previous: null })).toEqual({
      field: 'displayName',
      value: 'Ada Lovelace',
      previous: null,
    });
  });

  test('un champ inconnu, une valeur non textuelle ou un précédent illisible sont écartés', () => {
    expect(parseProfileEdit({ field: 'avatar', value: 'x.webp', previous: null })).toBeNull();
    expect(parseProfileEdit({ field: 'bio', value: 42, previous: '' })).toBeNull();
    expect(parseProfileEdit({ field: 'bio', value: 'Pionnière' })).toBeNull();
    expect(parseProfileEdit({ field: 'bio', value: 'Pionnière', previous: 42 })).toBeNull();
    expect(parseProfileEdit({ field: '', value: 'Pionnière', previous: '' })).toBeNull();
  });

  test('non-objet, tableau et texte sont écartés sans exception', () => {
    expect(parseProfileEdit(null)).toBeNull();
    expect(parseProfileEdit('bio')).toBeNull();
    expect(parseProfileEdit(['bio', 'Pionnière'])).toBeNull();
    expect(parseProfileEdit(undefined)).toBeNull();
  });
});

describe('la file persistée par compte', () => {
  test('sa clé porte le compte, et un autre compte ne la lit pas', () => {
    expect(profileEditsStorageKey('u-ada')).toBe('meeshy.profile-edits.u_u-ada');
    const storage = memoryStorage();
    const edits = profileEditQueueFor(storage, 'u-ada');
    edits.enqueue('bio', { field: 'bio', value: 'Pionnière', previous: '' });

    expect(profileEditQueueFor(storage, 'u-bob').size()).toBe(0);
    expect(storage.raw.has('meeshy.profile-edits.u_u-ada')).toBe(true);
  });

  test('une file recréée sur le même stockage retrouve les entrées en attente', () => {
    const storage = memoryStorage();
    const edits = profileEditQueueFor(storage, 'u-ada');
    edits.enqueue('bio', { field: 'bio', value: 'Pionnière', previous: '' });
    edits.enqueue('systemLanguage', { field: 'systemLanguage', value: 'en', previous: 'fr' });

    expect(profileEditQueueFor(storage, 'u-ada').pending()).toEqual([
      { field: 'bio', value: 'Pionnière', previous: '' },
      { field: 'systemLanguage', value: 'en', previous: 'fr' },
    ]);
  });

  test('une entrée corrompue dans le stockage est écartée sans faire tomber les autres', () => {
    const storage = memoryStorage();
    storage.setItem(
      profileEditsStorageKey('u-ada'),
      JSON.stringify([
        ['bio', { field: 'bio', value: 'Pionnière', previous: '' }],
        ['systemLanguage', { field: 'systemLanguage', value: 42, previous: 'fr' }],
        ['displayName', 'pas une entrée'],
      ]),
    );

    expect(profileEditQueueFor(storage, 'u-ada').pending()).toEqual([{ field: 'bio', value: 'Pionnière', previous: '' }]);
  });

  test('une seconde entrée du même champ remplace la première sans changer sa place', () => {
    const edits = profileEditQueueFor(memoryStorage(), 'u-ada');
    edits.enqueue('bio', { field: 'bio', value: 'Première', previous: '' });
    edits.enqueue('systemLanguage', { field: 'systemLanguage', value: 'en', previous: 'fr' });
    edits.enqueue('bio', { field: 'bio', value: 'Deuxième', previous: '' });

    expect(edits.size()).toBe(2);
    expect(edits.pending()).toEqual([
      { field: 'bio', value: 'Deuxième', previous: '' },
      { field: 'systemLanguage', value: 'en', previous: 'fr' },
    ]);
  });
});

describe('restorePendingProfileEdits — le rechargement hors ligne ne perd rien', () => {
  test('les entrées en attente se réappliquent au cache ET à la session, sans consommer la file', () => {
    const session = signedIn();
    const queryClient = new QueryClient();
    queryClient.setQueryData(MY_PROFILE_QUERY_KEY, profileOf());
    const edits = profileEditQueueFor(memoryStorage(), 'u-ada');
    edits.enqueue('bio', { field: 'bio', value: 'Pionnière', previous: '' });
    edits.enqueue('systemLanguage', { field: 'systemLanguage', value: 'en', previous: 'fr' });
    edits.enqueue('regionalLanguage', { field: 'regionalLanguage', value: '', previous: 'de' });
    edits.enqueue('displayName', { field: 'displayName', value: 'Ada Lovelace', previous: 'Ada L.' });

    restorePendingProfileEdits({ queryClient, session, edits });

    const cached = queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY);
    expect(cached?.bio).toBe('Pionnière');
    expect(cached?.systemLanguage).toBe('en');
    expect(cached?.regionalLanguage).toBeNull();
    expect(cached?.displayName).toBe('Ada Lovelace');
    expect(readerOf(session)).toEqual(['en']);
    const state = session.getState().session;
    expect(state.status === 'authenticated' ? state.user.displayName : undefined).toBe('Ada Lovelace');
    expect(edits.size()).toBe(4);
  });

  test('sans entrée en attente, cache et session restent tels quels', () => {
    const session = signedIn();
    const queryClient = new QueryClient();
    queryClient.setQueryData(MY_PROFILE_QUERY_KEY, profileOf());
    const edits = profileEditQueueFor(memoryStorage(), 'u-ada');

    restorePendingProfileEdits({ queryClient, session, edits });

    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.bio).toBe('');
    expect(readerOf(session)).toEqual(['fr', 'de']);
  });
});

describe('replayProfileEdits — le retour du réseau envoie dans l’ordre', () => {
  test('FIFO : un PATCH par champ, et la forme SERVIE confirme cache et session', async () => {
    const gateway = heldGateway();
    const session = signedIn({ user: { systemLanguage: 'en' } });
    const queryClient = new QueryClient();
    queryClient.setQueryData(MY_PROFILE_QUERY_KEY, profileOf({ bio: 'Pionnière', systemLanguage: 'en' }));
    const edits = profileEditQueueFor(memoryStorage(), 'u-ada');
    edits.enqueue('bio', { field: 'bio', value: 'Pionnière', previous: '' });
    edits.enqueue('systemLanguage', { field: 'systemLanguage', value: 'en', previous: 'fr' });

    const replay = replayProfileEdits(replayDepsOf({ transport: gateway.transport, session, queryClient, edits }));
    await gateway.arrival();
    expect(gateway.seen[0]).toEqual({ url: 'https://gate.test/api/v1/users/me', method: 'PATCH', body: { bio: 'Pionnière' } });
    gateway.release({ status: 200, body: { success: true, data: { user: wireUser({ bio: 'Pionnière' }) } } });

    await gateway.arrival();
    expect(gateway.seen[1]?.body).toEqual({ systemLanguage: 'en' });
    gateway.release({ status: 200, body: { success: true, data: { user: wireUser({ bio: 'Pionnière', systemLanguage: 'en' }) } } });
    await replay;

    expect(edits.size()).toBe(0);
    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.bio).toBe('Pionnière');
    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.systemLanguage).toBe('en');
    expect(readerOf(session)).toEqual(['en', 'de']);
  });

  test('un nom confirmé remplace la forme tapée, comme en ligne', async () => {
    const gateway = heldGateway();
    const session = signedIn({ user: { displayName: 'ada lovelace' } });
    const queryClient = new QueryClient();
    queryClient.setQueryData(MY_PROFILE_QUERY_KEY, profileOf({ displayName: 'ada lovelace' }));
    const edits = profileEditQueueFor(memoryStorage(), 'u-ada');
    edits.enqueue('displayName', { field: 'displayName', value: 'ada lovelace', previous: 'Ada L.' });

    const replay = replayProfileEdits(replayDepsOf({ transport: gateway.transport, session, queryClient, edits }));
    await gateway.arrival();
    gateway.release({ status: 200, body: { success: true, data: { user: wireUser({ displayName: 'Ada Lovelace' }) } } });
    await replay;

    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.displayName).toBe('Ada Lovelace');
    const state = session.getState().session;
    expect(state.status === 'authenticated' ? state.user.displayName : undefined).toBe('Ada Lovelace');
    expect(edits.size()).toBe(0);
  });

  test('retirer la langue régionale envoie une valeur vide et confirme le rang retiré', async () => {
    const gateway = heldGateway();
    const session = signedIn();
    session.getState().updateUser({ regionalLanguage: null });
    const queryClient = new QueryClient();
    queryClient.setQueryData(MY_PROFILE_QUERY_KEY, profileOf({ regionalLanguage: null }));
    const edits = profileEditQueueFor(memoryStorage(), 'u-ada');
    edits.enqueue('regionalLanguage', { field: 'regionalLanguage', value: '', previous: 'de' });

    const replay = replayProfileEdits(replayDepsOf({ transport: gateway.transport, session, queryClient, edits }));
    await gateway.arrival();
    expect(gateway.seen[0]?.body).toEqual({ regionalLanguage: '' });
    gateway.release({ status: 200, body: { success: true, data: { user: wireUser({ regionalLanguage: null }) } } });
    await replay;

    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.regionalLanguage).toBeNull();
    expect(readerOf(session)).toEqual(['fr']);
    expect(edits.size()).toBe(0);
  });

  test('une panne 503 arrête le rejeu : tout reste en file, à sa place', async () => {
    const gateway = heldGateway();
    const session = signedIn({ user: { systemLanguage: 'en' } });
    const queryClient = new QueryClient();
    queryClient.setQueryData(MY_PROFILE_QUERY_KEY, profileOf({ bio: 'Pionnière', systemLanguage: 'en' }));
    const edits = profileEditQueueFor(memoryStorage(), 'u-ada');
    edits.enqueue('bio', { field: 'bio', value: 'Pionnière', previous: '' });
    edits.enqueue('systemLanguage', { field: 'systemLanguage', value: 'en', previous: 'fr' });

    const replay = replayProfileEdits(replayDepsOf({ transport: gateway.transport, session, queryClient, edits }));
    await gateway.arrival();
    gateway.release({ status: 503, body: { success: false, error: 'Indisponible' } });
    await replay;

    expect(gateway.seen).toHaveLength(1);
    expect(edits.pending()).toEqual([
      { field: 'bio', value: 'Pionnière', previous: '' },
      { field: 'systemLanguage', value: 'en', previous: 'fr' },
    ]);
    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.bio).toBe('Pionnière');
  });

  test('un 429 n’est pas un refus : la file s’arrête et conserve tout', async () => {
    const gateway = heldGateway();
    const session = signedIn({ user: { systemLanguage: 'en' } });
    const queryClient = new QueryClient();
    queryClient.setQueryData(MY_PROFILE_QUERY_KEY, profileOf({ bio: 'Pionnière', systemLanguage: 'en' }));
    const edits = profileEditQueueFor(memoryStorage(), 'u-ada');
    edits.enqueue('bio', { field: 'bio', value: 'Pionnière', previous: '' });
    edits.enqueue('systemLanguage', { field: 'systemLanguage', value: 'en', previous: 'fr' });

    const replay = replayProfileEdits(replayDepsOf({ transport: gateway.transport, session, queryClient, edits }));
    await gateway.arrival();
    gateway.release({ status: 429, body: { success: false, error: 'Rate limit exceeded' } });
    await replay;

    expect(gateway.seen).toHaveLength(1);
    expect(edits.size()).toBe(2);
  });

  test('un refus permanent retire l’entrée, restaure le champ, annonce le refus, et le rejeu continue', async () => {
    const gateway = heldGateway();
    const session = signedIn({ user: { systemLanguage: 'en' } });
    const queryClient = new QueryClient();
    queryClient.setQueryData(MY_PROFILE_QUERY_KEY, profileOf({ bio: 'Pionnière', systemLanguage: 'en' }));
    const edits = profileEditQueueFor(memoryStorage(), 'u-ada');
    edits.enqueue('bio', { field: 'bio', value: 'Pionnière', previous: '' });
    edits.enqueue('systemLanguage', { field: 'systemLanguage', value: 'en', previous: 'fr' });
    const refusals: Array<{ readonly field: string; readonly error: string }> = [];
    const unsubscribe = onProfileEditRefused((refusal) => refusals.push(refusal));

    const replay = replayProfileEdits(replayDepsOf({ transport: gateway.transport, session, queryClient, edits }));
    await gateway.arrival();
    gateway.release({ status: 400, body: { success: false, error: 'Invalid data' } });

    await gateway.arrival();
    expect(gateway.seen[1]?.body).toEqual({ systemLanguage: 'en' });
    gateway.release({ status: 200, body: { success: true, data: { user: wireUser({ bio: '', systemLanguage: 'en' }) } } });
    await replay;
    unsubscribe();

    expect(refusals).toEqual([{ field: 'bio', error: 'Invalid data' }]);
    expect(edits.size()).toBe(0);
    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.bio).toBe('');
    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.systemLanguage).toBe('en');
    expect(readerOf(session)).toEqual(['en', 'de']);
  });

  test('un refus permanent ne restaure pas un champ déjà supplanté par une valeur plus récente', async () => {
    const gateway = heldGateway();
    const session = signedIn();
    const queryClient = new QueryClient();
    queryClient.setQueryData(MY_PROFILE_QUERY_KEY, profileOf({ bio: 'Autre bio' }));
    const edits = profileEditQueueFor(memoryStorage(), 'u-ada');
    edits.enqueue('bio', { field: 'bio', value: 'Pionnière', previous: '' });
    const refusals: Array<{ readonly field: string; readonly error: string }> = [];
    const unsubscribe = onProfileEditRefused((refusal) => refusals.push(refusal));

    const replay = replayProfileEdits(replayDepsOf({ transport: gateway.transport, session, queryClient, edits }));
    await gateway.arrival();
    gateway.release({ status: 400, body: { success: false, error: 'Invalid data' } });
    await replay;
    unsubscribe();

    expect(refusals).toEqual([{ field: 'bio', error: 'Invalid data' }]);
    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.bio).toBe('Autre bio');
    expect(edits.size()).toBe(0);
  });

  test('une file vide ne fait aucun appel', async () => {
    const gateway = heldGateway();
    const edits = profileEditQueueFor(memoryStorage(), 'u-ada');

    await replayProfileEdits(replayDepsOf({ transport: gateway.transport, session: signedIn(), queryClient: new QueryClient(), edits }));

    expect(gateway.seen).toHaveLength(0);
  });

  test('de bout en bout : une bio hors ligne part d’elle-même au retour du réseau', async () => {
    const gateway = heldGateway();
    const session = signedIn();
    const queryClient = new QueryClient();
    queryClient.setQueryData(MY_PROFILE_QUERY_KEY, profileOf());
    const edits = profileEditQueueFor(memoryStorage(), 'u-ada');
    const offlineDeps = {
      source: 'gateway' as const,
      transport: gateway.transport,
      session,
      queryClient,
      accounts: createAccountVault({ storage: memoryStorage(), now: () => NOW }),
      isOnline: () => false,
      edits,
    };

    expect(await performProfileEdit({ patch: { bio: 'Pionnière' }, deps: offlineDeps })).toEqual({ status: 'queued' });
    expect(gateway.seen).toHaveLength(0);
    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.bio).toBe('Pionnière');

    const replay = replayProfileEdits(replayDepsOf({ transport: gateway.transport, session, queryClient, edits }));
    await gateway.arrival();
    expect(gateway.seen[0]).toEqual({ url: 'https://gate.test/api/v1/users/me', method: 'PATCH', body: { bio: 'Pionnière' } });
    gateway.release({ status: 200, body: { success: true, data: { user: wireUser({ bio: 'Pionnière' }) } } });
    await replay;

    expect(edits.size()).toBe(0);
    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.bio).toBe('Pionnière');
  });
});

/** Ce que la passerelle sert ne connaît pas encore les éditions en attente : rien de tapé ne disparaît. */
describe('une édition en attente recouvre ce que la passerelle sert', () => {
  const waiting = () => {
    const gateway = heldGateway();
    const session = signedIn();
    const queryClient = new QueryClient();
    queryClient.setQueryData(MY_PROFILE_QUERY_KEY, profileOf({ firstName: 'Augusta', bio: 'Pionnière' }));
    const edits = profileEditQueueFor(memoryStorage(), 'u-ada');
    edits.enqueue('firstName', { field: 'firstName', value: 'Augusta', previous: 'Ada' });
    edits.enqueue('bio', { field: 'bio', value: 'Pionnière', previous: '' });
    return { gateway, session, queryClient, edits, held: () => queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY) };
  };

  test('l’accusé du premier champ ne rend pas l’ancienne valeur au second', async () => {
    const { gateway, session, queryClient, edits, held } = waiting();
    const replay = replayProfileEdits(replayDepsOf({ transport: gateway.transport, session, queryClient, edits }));
    await gateway.arrival();
    gateway.release({ status: 200, body: { success: true, data: { user: wireUser({ firstName: 'Augusta' }) } } });
    await gateway.arrival();
    expect(held()?.bio).toBe('Pionnière');
    gateway.release({ status: 503, body: { success: false, error: 'panne' } });
    await replay;
    expect(held()).toMatchObject({ firstName: 'Augusta', bio: 'Pionnière' });
  });

  test('une relecture de `GET /me` garde ce qui attend', async () => {
    const { gateway, session, queryClient, edits, held } = waiting();
    bindProfileEdits(queryClient, () => edits);
    const read = queryClient.fetchQuery({ ...myProfileQueryOptions({ source: 'gateway', transport: gateway.transport }), staleTime: 0 });
    await gateway.arrival();
    gateway.release({ status: 200, body: { success: true, data: { user: wireUser({ lastName: 'Byron' }) } } });
    await read;
    expect(held()).toMatchObject({ firstName: 'Augusta', lastName: 'Byron', bio: 'Pionnière' });
    expect(session.getState().session.status).toBe('authenticated');
  });

  test('une session à renouveler n’est pas un refus : tout attend', async () => {
    const { gateway, session, queryClient, edits, held } = waiting();
    const replay = replayProfileEdits(replayDepsOf({ transport: gateway.transport, session, queryClient, edits }));
    await gateway.arrival();
    gateway.release({ status: 401, body: { success: false, error: 'session expirée' } });
    await replay;
    expect(edits.size()).toBe(2);
    expect(held()?.firstName).toBe('Augusta');
  });
});
