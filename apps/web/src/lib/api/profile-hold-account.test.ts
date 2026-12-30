import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { createAccountVault } from './accounts';
import { createHttpTransport } from './http';
import { MY_PROFILE_QUERY_KEY, myProfileQueryOptions } from './profile';
import { performImageUpdate, performProfileEdit, type ProfileActionDeps } from './profile-actions';
import { profileEditQueueFor, replayProfileEdits } from './profile-edits';
import { followServedProfile } from './served-profile-session';
import { createSessionStore } from './session';

/**
 * UNE ÉDITION TIENT LE PROFIL DE SON COMPTE, PAS CELUI DU SUIVANT (#6325) —
 * la réponse d'un compte parti ne se règle jamais (#8674) : sans fin au départ,
 * la session suivante ne suivait plus son profil servi.
 */
const NOW = Date.UTC(2026, 11, 30, 9, 0, 0);

const memory = () => {
  const rows = new Map<string, string>();
  return {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => void rows.set(key, value),
    removeItem: (key: string) => void rows.delete(key),
  };
};

const wire = (id: string, systemLanguage: string) => ({
  id,
  username: id,
  displayName: id,
  firstName: id,
  lastName: 'x',
  bio: '',
  avatar: null,
  banner: null,
  systemLanguage,
  regionalLanguage: null,
  customDestinationLanguage: null,
  createdAt: '2025-03-14T09:00:00.000Z',
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

type Edit = (deps: ProfileActionDeps & { readonly edits: ReturnType<typeof profileEditQueueFor> }) => Promise<unknown>;

async function languageAfterSwitchDuring(edit: Edit): Promise<readonly (string | undefined)[]> {
  const session = createSessionStore({ storage: memory(), now: () => NOW });
  const login = (id: string): void =>
    session.getState().establish({ user: { id, username: id, displayName: id, systemLanguage: 'fr' }, token: `t-${id}`, sessionToken: `s-${id}`, expiresIn: 3600 });
  const user = () => {
    const current = session.getState().session;
    return current.status === 'authenticated' ? current.user : undefined;
  };
  const me = (): string => user()?.id ?? '';
  login('u-a');
  const accounts = createAccountVault({ storage: memory(), now: () => NOW });
  const queryClient = new QueryClient();
  const fetchImpl = ((_: unknown, init?: RequestInit) =>
    (init?.method ?? 'GET') === 'GET'
      ? Promise.resolve(new Response(JSON.stringify({ success: true, data: { user: wire(me(), 'es') } }), { status: 200, headers: { 'content-type': 'application/json' } }))
      : new Promise<Response>(() => undefined)) as typeof fetch;
  const transport = createHttpTransport({ base: 'https://gate.test', fetchImpl, timeoutMs: 0, identity: me, credential: () => ({ kind: 'registered', token: me() }) });
  followServedProfile({ queryClient, session, accounts });
  const edits = profileEditQueueFor(memory(), 'u-a');
  const deps = { source: 'gateway' as const, transport, queryClient, session, accounts, edits, isOnline: () => true };
  const readServed = async (): Promise<string | undefined> => {
    queryClient.removeQueries({ queryKey: MY_PROFILE_QUERY_KEY });
    await queryClient.fetchQuery(myProfileQueryOptions({ source: 'gateway', transport }));
    await settle();
    return user()?.systemLanguage;
  };
  void edit(deps);
  await settle();
  const during = await readServed();
  login('u-b');
  const next = await readServed();
  login('u-a');
  return [during, next, await readServed()];
}

/* Tenu pendant l'édition d'Ada ; suivi sous Bob, puis sous Ada revenue. */
const FOLLOWED = ['fr', 'es', 'es'];

describe('le compte change pendant une édition de profil en vol', () => {
  test('le rejeu d’une édition hors ligne', async () => {
    const replay: Edit = (deps) => {
      deps.edits.enqueue('bio', { field: 'bio', value: 'neuf', previous: '' });
      return replayProfileEdits(deps);
    };
    expect(await languageAfterSwitchDuring(replay)).toEqual(FOLLOWED);
  });

  test('une édition faite en ligne', async () => {
    expect(await languageAfterSwitchDuring((deps) => performProfileEdit({ patch: { bio: 'neuf' }, deps }))).toEqual(FOLLOWED);
  });

  test('une photo', async () => {
    const photo: Edit = (deps) =>
      performImageUpdate({ kind: 'avatar', file: new Blob(['x'], { type: 'image/png' }), deps: { ...deps, recompress: () => new Promise<Blob>(() => undefined) } });
    expect(await languageAfterSwitchDuring(photo)).toEqual(FOLLOWED);
  });

  test('le compte change entre deux éditions rejouées : la seconde ne part pas sous Bob, et sa session ne prend rien d’Ada', async () => {
    const session = createSessionStore({ storage: memory(), now: () => NOW });
    const login = (id: string): void =>
      session.getState().establish({ user: { id, username: id, displayName: id, systemLanguage: 'fr' }, token: `t-${id}`, sessionToken: `s-${id}`, expiresIn: 3600 });
    const me = (): string => {
      const current = session.getState().session;
      return current.status === 'authenticated' ? current.user.id : '';
    };
    login('u-a');
    const queryClient = new QueryClient();
    const sent: string[] = [];
    const fetchImpl = (async (_: unknown, init?: RequestInit) => {
      sent.push(`${me()}:${String(init?.body)}`);
      return new Response(JSON.stringify({ success: true, data: { user: wire('u-a', 'de') } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const transport = createHttpTransport({ base: 'https://gate.test', fetchImpl, timeoutMs: 0, identity: me, credential: () => ({ kind: 'registered', token: me() }) });
    const edits = profileEditQueueFor(memory(), 'u-a');
    edits.enqueue('bio', { field: 'bio', value: 'neuf', previous: '' });
    edits.enqueue('firstName', { field: 'firstName', value: 'Ada', previous: '' });
    /* La bascule tombe pendant que la confirmation annule les relectures. */
    queryClient.cancelQueries = async () => login('u-b');
    await replayProfileEdits({ source: 'gateway', transport, queryClient, session, accounts: createAccountVault({ storage: memory(), now: () => NOW }), edits, isOnline: () => true });
    expect(sent).toHaveLength(1);
    const current = session.getState().session;
    expect(current.status === 'authenticated' ? [current.user.username, current.user.systemLanguage] : null).toEqual(['u-b', 'fr']);
  });
});
