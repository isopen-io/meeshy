import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import type { ApiResult } from '@/lib/api/http';
import type { SocketClient } from '@/lib/net/socket';

import {
  bindInterlocutorRevalidation,
  createInterlocutorRevalidation,
  directPeerIds,
  REVALIDATION_INTERVAL_MS,
  REVALIDATION_LIMIT,
} from './interlocutor-revalidation';
import { repaintKnownIdentity } from './identity-updated';
import type { SafeStorage } from '@/lib/storage';
import { createKnownPeopleStore, type KnownPeopleStore, type ObservedPerson } from './known-people-store';

/**
 * **AU RETOUR EN LIGNE, LES INTERLOCUTEURS DES DIRECTES SONT RELUS** (#23311,
 * miroir d'`InterlocutorIdentityRepainter.revalidate` iOS) — à chaque
 * authentification du socket, au plus {@link REVALIDATION_LIMIT} personnes,
 * au plus une fois par {@link REVALIDATION_INTERVAL_MS}, quelle que soit la
 * version tenue et quelle que soit la capacité `identity-ref` : une rangée en
 * cache qui montre une identité dépassée est repeinte sans spinner.
 */

const ME = 'u-me';
const ADA = 'u-ada';

type Load = (ids: readonly string[]) => Promise<ApiResult<readonly ObservedPerson[]>>;

const directRow = (peer: string, name: string, avatar: string | null) => ({
  id: `c-${peer}`,
  type: 'direct',
  participants: [
    { id: `p-me-${peer}`, userId: ME, displayName: 'Moi', avatar: null, user: { id: ME, username: 'moi', displayName: 'Moi', avatar: null } },
    { id: `p-${peer}`, userId: peer, displayName: name, avatar, user: { id: peer, username: name.toLowerCase(), displayName: name, avatar } },
  ],
});

const listOf = (rows: readonly unknown[]) => ({ pages: [{ conversations: rows, pagination: {}, cursorPagination: {} }], pageParams: [undefined] });

const seeded = (rows: readonly unknown[]) => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(['conversations'], listOf(rows));
  return queryClient;
};

const served: ObservedPerson = { id: ADA, username: 'ada_l', displayName: 'Ada Lovelace', avatar: 'ada-v2.webp', ring: null, identityVersion: 'v2' };

const recordingLoad = (people: readonly ObservedPerson[] = [served]) => {
  const calls: (readonly string[])[] = [];
  const load: Load = async (ids) => {
    calls.push(ids);
    return { ok: true, status: 200, data: people.filter((person) => ids.includes(person.id)) };
  };
  return { calls, load };
};

const memoryStorage = (): SafeStorage => {
  const kept = new Map<string, string>();
  return { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value), removeItem: (key) => void kept.delete(key) };
};

const subject = (params: { readonly queryClient: QueryClient; readonly store?: KnownPeopleStore; readonly load: Load; readonly now?: () => number; readonly storage?: SafeStorage; readonly viewerId?: string }) =>
  createInterlocutorRevalidation({
    store: params.store ?? createKnownPeopleStore(),
    load: params.load,
    queryClient: params.queryClient,
    viewerId: () => params.viewerId ?? ME,
    storage: params.storage ?? memoryStorage(),
    repaint: (entry) => repaintKnownIdentity(params.queryClient, entry),
    ...(params.now === undefined ? {} : { now: params.now }),
  });

type Row = { readonly participants: readonly Record<string, unknown>[] };
const firstRow = (queryClient: QueryClient): Row | undefined =>
  queryClient.getQueryData<{ pages: { conversations: Row[] }[] }>(['conversations'])?.pages[0]?.conversations[0];

describe('directPeerIds (#23311)', () => {
  test("l'autre de chaque directe, dans l'ordre de la liste, une fois, jamais moi ni un groupe", () => {
    const group = { id: 'c-g', type: 'group', participants: [{ userId: 'u-kwame' }] };
    const data = listOf([directRow(ADA, 'Ada', null), group, directRow('u-lina', 'Lina', null), directRow(ADA, 'Ada', null)]);
    expect(directPeerIds(data, ME)).toEqual([ADA, 'u-lina']);
  });

  test('au plus la borne, trois cents', () => {
    const rows = Array.from({ length: REVALIDATION_LIMIT + 20 }, (_, index) => directRow(`u-${index}`, `P${index}`, null));
    expect(directPeerIds(listOf(rows), ME)).toHaveLength(REVALIDATION_LIMIT);
    expect(REVALIDATION_LIMIT).toBe(300);
  });
});

describe('la relecture bornée des interlocuteurs (#23311)', () => {
  test('relit quelle que soit la version tenue, par lots de cent, et repeint la rangée en retard', async () => {
    const rows = Array.from({ length: 150 }, (_, index) => directRow(`u-${index}`, `P${index}`, null));
    const queryClient = seeded([directRow(ADA, 'Ada', 'ada-v1.webp'), ...rows]);
    const store = createKnownPeopleStore();
    store.remember([{ ...served }]);
    const { calls, load } = recordingLoad();

    await subject({ queryClient, store, load }).revalidate();

    expect(calls.map((batch) => batch.length)).toEqual([100, 51]);
    const peer = firstRow(queryClient)?.participants[1];
    expect(peer?.['displayName']).toBe('Ada Lovelace');
    expect(peer?.['avatar']).toBe('ada-v2.webp');
    expect(peer?.['user']).toEqual({ id: ADA, username: 'ada_l', displayName: 'Ada Lovelace', avatar: 'ada-v2.webp' });
    expect(store.person(ADA)?.identityVersion).toBe('v2');
  });

  test('une rangée déjà à jour garde son identité — aucun rendu inutile', async () => {
    const queryClient = seeded([directRow(ADA, 'Ada Lovelace', 'ada-v2.webp')]);
    const row = firstRow(queryClient);
    queryClient.setQueryData(['conversations'], listOf([{ ...row, participants: row?.participants.map((p) => (p['userId'] === ADA ? { ...p, user: { id: ADA, username: 'ada_l', displayName: 'Ada Lovelace', avatar: 'ada-v2.webp' } } : p)) }]));
    const before = queryClient.getQueryData(['conversations']);

    await subject({ queryClient, load: recordingLoad().load }).revalidate();

    expect(queryClient.getQueryData(['conversations'])).toBe(before);
  });

  test('au plus une fois toutes les cinq minutes, sauf demande expresse', async () => {
    let clock = 1_000_000;
    const { calls, load } = recordingLoad();
    const revalidation = subject({ queryClient: seeded([directRow(ADA, 'Ada', null)]), load, now: () => clock });

    await revalidation.revalidate();
    clock += REVALIDATION_INTERVAL_MS - 1;
    await revalidation.revalidate();
    expect(calls).toHaveLength(1);
    await revalidation.revalidate({ force: true });
    expect(calls).toHaveLength(2);
    clock += REVALIDATION_INTERVAL_MS;
    await revalidation.revalidate();
    expect(calls).toHaveLength(3);
    expect(REVALIDATION_INTERVAL_MS).toBe(300_000);
  });

  /** RECHARGER LA PAGE (#26652) : un autre sujet, le même appareil. */
  const reload = async (params: { readonly after: number; readonly viewerId?: string; readonly storage?: SafeStorage; readonly firstFails?: boolean }) => {
    const storage = params.storage ?? memoryStorage();
    const start = 1_000_000;
    const first = recordingLoad();
    const failing: Load = async () => ({ ok: false, status: 503, error: 'panne' });
    const queryClient = seeded([directRow(ADA, 'Ada', null)]);
    await subject({ queryClient, load: params.firstFails === true ? failing : first.load, now: () => start, storage }).revalidate();
    const second = recordingLoad();
    await subject({ queryClient, load: second.load, now: () => start + params.after, storage, ...(params.viewerId === undefined ? {} : { viewerId: params.viewerId }) }).revalidate();
    return second.calls.length;
  };

  test('recharger la page à deux minutes ne relit personne ; à six, si', async () => {
    expect(await reload({ after: 2 * 60_000 })).toBe(0);
    expect(await reload({ after: 6 * 60_000 })).toBe(1);
  });

  test('un autre compte, une horloge reculée, une première lecture en échec ou un stockage refusé relisent', async () => {
    const refused: SafeStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    };
    expect(await reload({ after: 1_000, viewerId: 'u-autre' })).toBe(1);
    expect(await reload({ after: -60_000 })).toBe(1);
    expect(await reload({ after: 1_000, firstFails: true })).toBe(1);
    expect(await reload({ after: 1_000, storage: refused })).toBe(1);
  });

  test('un échec de la route laisse la liste intacte', async () => {
    const queryClient = seeded([directRow(ADA, 'Ada', 'ada-v1.webp')]);
    const before = queryClient.getQueryData(['conversations']);
    const load: Load = async () => ({ ok: false, status: 429, error: 'IDENTITY_LOOKUP_BUDGET_EXCEEDED' });

    await subject({ queryClient, load }).revalidate();

    expect(queryClient.getQueryData(['conversations'])).toBe(before);
  });

  test('sans liste en cache : aucune relecture', async () => {
    const { calls, load } = recordingLoad();
    await subject({ queryClient: new QueryClient(), load }).revalidate();
    expect(calls).toEqual([]);
  });
});

describe('le branchement au socket (#23311)', () => {
  const fakeSocket = () => {
    const handlers = new Map<string, Set<(payload: unknown) => void>>();
    const socket: SocketClient = {
      connected: true,
      connect: () => undefined,
      disconnect: () => undefined,
      emit: () => undefined,
      on: (event, handler) => {
        handlers.set(event, (handlers.get(event) ?? new Set()).add(handler as (payload: unknown) => void));
      },
      off: (event, handler) => {
        handlers.get(event)?.delete(handler as (payload: unknown) => void);
      },
    };
    const fire = (event: string) => handlers.get(event)?.forEach((handler) => handler({}));
    const count = () => [...handlers.values()].reduce((total, set) => total + set.size, 0);
    return { socket, fire, count };
  };

  test('relit à la liaison et à chaque (ré)authentification ; se défait entièrement', () => {
    let revalidations = 0;
    const { socket, fire, count } = fakeSocket();
    const unbind = bindInterlocutorRevalidation({
      socket,
      revalidation: {
        revalidate: async () => {
          revalidations += 1;
        },
      },
    });

    expect(revalidations).toBe(1);
    fire(SERVER_EVENTS.AUTHENTICATED);
    expect(revalidations).toBe(2);
    unbind();
    expect(count()).toBe(0);
  });

  test('chargé à la demande : le module arrivé, l’authentification est écoutée ; défait avant, rien ne s’abonne', async () => {
    const { bindInterlocutorRevalidationLazily } = await import('./interlocutor-revalidation-binding');
    const bound = fakeSocket();
    const unbind = bindInterlocutorRevalidationLazily({ socket: bound.socket, queryClient: new QueryClient(), viewerId: () => ME, repaint: () => undefined });
    await import('./interlocutor-revalidation-live');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(bound.count()).toBe(1);
    unbind();
    expect(bound.count()).toBe(0);

    const early = fakeSocket();
    bindInterlocutorRevalidationLazily({ socket: early.socket, queryClient: new QueryClient(), viewerId: () => ME, repaint: () => undefined })();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(early.count()).toBe(0);
  });
});
