import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { scriptedGateway } from '@/test-support/scripted-transport';

import { createAccountVault, type AccountVault } from './accounts';
import { MY_PROFILE_QUERY_KEY, type MyProfile } from './profile';
import { performContactVerification, performUsernameChange, type IdentityActionDeps } from './identity-actions';
import { createSessionStore, type SessionStorage, type SessionUser } from './session';

/**
 * LES GESTES D'IDENTITÉ (#6326) — la confirmation écrit cache, session et
 * coffre de comptes ensemble, comme `profile-actions.ts` ; le mot de passe
 * ne traverse jamais une écriture persistée. Le pseudo ne rend que
 * `{ username }` : la confirmation relit `GET /me`. La vérification de
 * contact rend le profil complet : il est décodé et confirmé sans relecture.
 */

const NOW = Date.UTC(2026, 9, 1, 12, 0, 0);
const PASSWORD = 'mot-de-passe-secret';

const trackedStorage = () => {
  const data = new Map<string, string>();
  const storage: SessionStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
  return { storage, values: () => [...data.values()] };
};

const signedIn = (params: { readonly storage?: SessionStorage; readonly user?: Partial<SessionUser> } = {}) => {
  const store = createSessionStore({ storage: params.storage ?? trackedStorage().storage, now: () => NOW });
  store.getState().establish({
    user: { id: 'u-ada', username: 'ada', displayName: 'Ada L.', systemLanguage: 'fr', regionalLanguage: 'de', ...params.user },
    token: 'jeton-de-test',
    sessionToken: 'session-de-test',
    expiresIn: 3600,
  });
  return store;
};

const sessionUser = (store: ReturnType<typeof signedIn>) => {
  const state = store.getState().session;
  return state.status === 'authenticated' ? state.user : undefined;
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
  phoneNumber: null,
  systemLanguage: 'fr',
  regionalLanguage: 'de',
  customDestinationLanguage: null,
  emailVerifiedAt: '2026-01-02T00:00:00.000Z',
  phoneVerifiedAt: null,
  createdAt: '2025-03-14T09:00:00.000Z',
  ...overrides,
});

const depsOf = (params: {
  readonly transport: IdentityActionDeps['transport'];
  readonly session: ReturnType<typeof signedIn>;
  readonly queryClient: QueryClient;
  readonly accounts: AccountVault;
  readonly online?: boolean;
}): IdentityActionDeps => ({
  source: 'gateway',
  transport: params.transport,
  session: params.session,
  queryClient: params.queryClient,
  accounts: params.accounts,
  isOnline: () => params.online ?? true,
});

const seeded = () => {
  const sessionStorage = trackedStorage();
  const accountsStorage = trackedStorage();
  const session = signedIn({ storage: sessionStorage.storage });
  const accounts = createAccountVault({ storage: accountsStorage.storage, now: () => NOW });
  const held = sessionUser(session);
  if (held !== undefined) accounts.noteActive(held);
  const queryClient = new QueryClient();
  queryClient.setQueryData(MY_PROFILE_QUERY_KEY, profileOf());
  return { session, accounts, queryClient, sessionStorage, accountsStorage };
};

describe('performUsernameChange — PATCH puis relecture GET /me', () => {
  test('succès : cache, session, coffre et copies en cache suivent le nouveau pseudo, sans mot de passe persisté', async () => {
    const { session, accounts, queryClient, sessionStorage, accountsStorage } = seeded();
    const copiesKey = ['test', 'copies'] as const;
    queryClient.setQueryData(copiesKey, [{ userId: 'u-ada', username: 'ada', displayName: 'Ada L.' }]);
    const { deps, calls } = scriptedGateway({
      'PATCH /api/v1/users/me/username': { ok: true, data: { username: 'ada-nouvelle' } },
      'GET /api/v1/me': { ok: true, data: { user: wireUser({ username: 'ada-nouvelle' }) } },
    });

    const outcome = await performUsernameChange({
      newUsername: 'ada-nouvelle',
      currentPassword: PASSWORD,
      deps: depsOf({ transport: deps.transport, session, queryClient, accounts }),
    });

    expect(outcome).toEqual({ status: 'saved' });
    expect(calls().map((call) => `${call.method} ${call.path}`)).toEqual(['PATCH /api/v1/users/me/username', 'GET /api/v1/me']);
    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.username).toBe('ada-nouvelle');
    expect(sessionUser(session)?.username).toBe('ada-nouvelle');
    expect(accounts.list()[0]?.user.username).toBe('ada-nouvelle');
    expect(queryClient.getQueryData<{ username: string }[]>(copiesKey)?.[0]?.username).toBe('ada-nouvelle');
    expect([...sessionStorage.values(), ...accountsStorage.values()].join('\n')).not.toContain(PASSWORD);
  });

  test('refusé : aucun état ne bouge et GET /me n’est pas lu', async () => {
    const { session, accounts, queryClient } = seeded();
    const { deps, calls } = scriptedGateway({
      'PATCH /api/v1/users/me/username': { ok: false, status: 400, error: 'Current password is incorrect' },
    });

    const outcome = await performUsernameChange({
      newUsername: 'ada-nouvelle',
      currentPassword: 'faux',
      deps: depsOf({ transport: deps.transport, session, queryClient, accounts }),
    });

    expect(outcome).toMatchObject({ status: 'refused', failure: { error: 'Current password is incorrect', field: 'currentPassword' } });
    expect(calls()).toHaveLength(1);
    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.username).toBe('ada');
    expect(sessionUser(session)?.username).toBe('ada');
    expect(accounts.list()[0]?.user.username).toBe('ada');
  });

  test('429 : l’instant du prochain changement permis remonte, l’état reste intact', async () => {
    const { session, accounts, queryClient } = seeded();
    const { deps } = scriptedGateway({
      'PATCH /api/v1/users/me/username': {
        ok: false,
        status: 429,
        error: 'Username change limited to once every 30 days',
        nextChangeAllowedAt: '2026-10-31T12:00:00.000Z',
      },
    });

    const outcome = await performUsernameChange({
      newUsername: 'ada-nouvelle',
      currentPassword: PASSWORD,
      deps: depsOf({ transport: deps.transport, session, queryClient, accounts }),
    });

    expect(outcome).toMatchObject({ status: 'refused', failure: { field: 'newUsername', nextChangeAllowedAt: '2026-10-31T12:00:00.000Z' } });
    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.username).toBe('ada');
    expect(sessionUser(session)?.username).toBe('ada');
  });

  test('hors ligne : refusé sans appel', async () => {
    const { session, accounts, queryClient } = seeded();
    const { deps, calls } = scriptedGateway({});

    const outcome = await performUsernameChange({
      newUsername: 'ada-nouvelle',
      currentPassword: PASSWORD,
      deps: depsOf({ transport: deps.transport, session, queryClient, accounts, online: false }),
    });

    expect(outcome).toEqual({ status: 'offline' });
    expect(calls()).toEqual([]);
  });

  test('pseudo invalide : refusé sous son champ, sans appel', async () => {
    const { session, accounts, queryClient } = seeded();
    const { deps, calls } = scriptedGateway({});

    const outcome = await performUsernameChange({
      newUsername: 'ab',
      currentPassword: PASSWORD,
      deps: depsOf({ transport: deps.transport, session, queryClient, accounts }),
    });

    expect(outcome).toEqual({ status: 'invalid', field: 'newUsername' });
    expect(calls()).toEqual([]);
  });
});

describe('performContactVerification — le profil servi est décodé et confirmé', () => {
  test('téléphone : le nouveau numéro arrive masqué et vérifié, sans relecture', async () => {
    const { session, accounts, queryClient } = seeded();
    const { deps, calls } = scriptedGateway({
      'POST /api/v1/users/me/contact-changes/phone/verify': {
        ok: true,
        data: {
          message: 'Contact updated successfully',
          user: wireUser({ phoneNumber: '+33699998888', phoneVerifiedAt: '2026-10-01T00:00:00.000Z' }),
        },
      },
    });

    const outcome = await performContactVerification({
      channel: 'phone',
      code: '123456',
      deps: depsOf({ transport: deps.transport, session, queryClient, accounts }),
    });

    expect(outcome).toEqual({ status: 'saved' });
    expect(calls()).toEqual([{ method: 'POST', path: '/api/v1/users/me/contact-changes/phone/verify', body: { code: '123456' } }]);
    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.phone).toEqual({ masked: '+33 •••• 88', verified: true });
    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.email).toEqual({ masked: 'a•••@meeshy.example', verified: true });
  });

  test('e-mail : la nouvelle adresse arrive masquée et vérifiée', async () => {
    const { session, accounts, queryClient } = seeded();
    const { deps } = scriptedGateway({
      'POST /api/v1/users/me/contact-changes/email/verify': {
        ok: true,
        data: { message: 'Contact updated successfully', user: wireUser({ email: 'nouvelle@meeshy.example' }) },
      },
    });

    const outcome = await performContactVerification({
      channel: 'email',
      code: 'jeton-du-lien',
      deps: depsOf({ transport: deps.transport, session, queryClient, accounts }),
    });

    expect(outcome).toEqual({ status: 'saved' });
    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.email).toEqual({ masked: 'n•••@meeshy.example', verified: true });
  });

  test('code faux : refusé sous le code, le profil en cache reste intact', async () => {
    const { session, accounts, queryClient } = seeded();
    const { deps } = scriptedGateway({
      'POST /api/v1/users/me/contact-changes/phone/verify': { ok: false, status: 400, error: 'Invalid verification code' },
    });

    const outcome = await performContactVerification({
      channel: 'phone',
      code: '000000',
      deps: depsOf({ transport: deps.transport, session, queryClient, accounts }),
    });

    expect(outcome).toMatchObject({ status: 'refused', failure: { error: 'Invalid verification code', field: 'code' } });
    expect(queryClient.getQueryData<MyProfile>(MY_PROFILE_QUERY_KEY)?.phone).toBeNull();
    expect(sessionUser(session)?.username).toBe('ada');
  });

  test('hors ligne : refusé sans appel', async () => {
    const { session, accounts, queryClient } = seeded();
    const { deps, calls } = scriptedGateway({});

    const outcome = await performContactVerification({
      channel: 'phone',
      code: '123456',
      deps: depsOf({ transport: deps.transport, session, queryClient, accounts, online: false }),
    });

    expect(outcome).toEqual({ status: 'offline' });
    expect(calls()).toEqual([]);
  });
});
